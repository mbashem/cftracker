package auth

import (
    "context"
    "database/sql"
    "errors"
    "time"
)

type TokenRepository struct {
    db      *sql.DB
    timeout time.Duration
}

func NewTokenRepository(db *sql.DB, timeout time.Duration) *TokenRepository {
    return &TokenRepository{db: db, timeout: timeout}
}

type tokenGrant struct {
    familyID         string
    userID           int64
    issuedAt         time.Time
    refreshExpiresAt time.Time
}

type issueTokenPair func(tokenGrant) (TokenPair, error)

func (repository *TokenRepository) create(ctx context.Context, userID int64, tokenHash []byte, familyTTL, refreshTTL time.Duration, issue issueTokenPair) (TokenPair, error) {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    tx, err := repository.db.BeginTx(ctx, nil)
    if err != nil {
        return TokenPair{}, err
    }
    defer tx.Rollback()

    // Serialize creation of a refresh token family with logout-all for the same account.
    if err := lockTokenFamilyOwner(ctx, tx, userID); err != nil {
        return TokenPair{}, err
    }
    now := time.Now()
    grant := tokenGrant{userID: userID, issuedAt: now, refreshExpiresAt: now.Add(refreshTTL)}
    err = tx.QueryRowContext(ctx, `
        INSERT INTO auth_refresh_token_families (user_id, created_at, last_used_at, expires_at)
        VALUES ($1, $2, $2, $3) RETURNING id
    `, userID, now, now.Add(familyTTL)).Scan(&grant.familyID)
    if err != nil {
        return TokenPair{}, err
    }
    return commitTokenPair(ctx, tx, grant, tokenHash, issue)
}

func (repository *TokenRepository) rotateRefreshToken(ctx context.Context, currentHash, nextHash []byte, refreshTTL time.Duration, issue issueTokenPair) (TokenPair, error) {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    tx, err := repository.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
    if err != nil {
        return TokenPair{}, err
    }
    defer tx.Rollback()

    var grant tokenGrant
    var familyExpiresAt time.Time
    var revoked bool
    // Lock the refresh token family first. Read token state in a fresh snapshot after acquiring
    // the lock so a waiter sees any rotation committed by the lock's prior owner.
    err = tx.QueryRowContext(ctx, `
        SELECT id, user_id, expires_at, revoked_at IS NOT NULL
        FROM auth_refresh_token_families
        WHERE id = (SELECT family_id FROM auth_refresh_tokens WHERE token_hash = $1)
        FOR UPDATE
    `, currentHash).Scan(&grant.familyID, &grant.userID, &familyExpiresAt, &revoked)
    if errors.Is(err, sql.ErrNoRows) {
        return TokenPair{}, ErrInvalidRefreshToken
    }
    if err != nil {
        return TokenPair{}, err
    }
    now := time.Now()
    if revoked {
        return TokenPair{}, ErrRefreshTokenRevoked
    }
    if !now.Before(familyExpiresAt) {
        return TokenPair{}, ErrRefreshTokenExpired
    }

    var tokenExpiresAt time.Time
    var consumed bool
    err = tx.QueryRowContext(ctx, `
        SELECT expires_at, used_at IS NOT NULL FROM auth_refresh_tokens WHERE token_hash = $1
    `, currentHash).Scan(&tokenExpiresAt, &consumed)
    if err != nil {
        return TokenPair{}, err
    }
    if consumed {
        if _, err := tx.ExecContext(ctx, "UPDATE auth_refresh_token_families SET revoked_at = $2 WHERE id = $1", grant.familyID, now); err != nil {
            return TokenPair{}, err
        }
        // Persist revocation before returning the generic invalid-credential error.
        if err := tx.Commit(); err != nil {
            return TokenPair{}, err
        }
        return TokenPair{}, ErrInvalidRefreshToken
    }
    if !now.Before(tokenExpiresAt) {
        return TokenPair{}, ErrRefreshTokenExpired
    }
    if _, err := tx.ExecContext(ctx, "UPDATE auth_refresh_tokens SET used_at = $2 WHERE token_hash = $1", currentHash, now); err != nil {
        return TokenPair{}, err
    }
    if _, err := tx.ExecContext(ctx, "UPDATE auth_refresh_token_families SET last_used_at = $2 WHERE id = $1", grant.familyID, now); err != nil {
        return TokenPair{}, err
    }
    grant.issuedAt = now
    grant.refreshExpiresAt = now.Add(refreshTTL)
    if familyExpiresAt.Before(grant.refreshExpiresAt) {
        grant.refreshExpiresAt = familyExpiresAt
    }
    return commitTokenPair(ctx, tx, grant, nextHash, issue)
}

func commitTokenPair(ctx context.Context, tx *sql.Tx, grant tokenGrant, tokenHash []byte, issue issueTokenPair) (TokenPair, error) {
    if _, err := tx.ExecContext(ctx, `
        INSERT INTO auth_refresh_tokens (token_hash, family_id, created_at, expires_at)
        VALUES ($1, $2, $3, $4)
    `, tokenHash, grant.familyID, grant.issuedAt, grant.refreshExpiresAt); err != nil {
        return TokenPair{}, err
    }
    pair, err := issue(grant)
    if err != nil {
        return TokenPair{}, err
    }
    // Return credentials only after both token and family changes are durable.
    if err := tx.Commit(); err != nil {
        return TokenPair{}, err
    }
    return pair, nil
}

func lockTokenFamilyOwner(ctx context.Context, tx *sql.Tx, userID int64) error {
    var lockedUserID int64
    return tx.QueryRowContext(ctx, "SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE", userID).Scan(&lockedUserID)
}

func (repository *TokenRepository) revoke(ctx context.Context, tokenHash []byte) error {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    // A rotated token can still identify its family when logout races with refresh.
    _, err := repository.db.ExecContext(ctx, `
        UPDATE auth_refresh_token_families SET revoked_at = clock_timestamp()
        WHERE id = (SELECT family_id FROM auth_refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL
    `, tokenHash)
    return err
}

func (repository *TokenRepository) revokeAll(ctx context.Context, userID int64) error {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    tx, err := repository.db.BeginTx(ctx, nil)
    if err != nil {
        return err
    }
    defer tx.Rollback()
    if err := lockTokenFamilyOwner(ctx, tx, userID); err != nil {
        if errors.Is(err, sql.ErrNoRows) {
            return nil
        }
        return err
    }
    if _, err := tx.ExecContext(ctx, `
        UPDATE auth_refresh_token_families SET revoked_at = clock_timestamp()
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > statement_timestamp()
    `, userID); err != nil {
        return err
    }
    return tx.Commit()
}

// DeleteExpiredRefreshTokenFamilies removes one bounded batch. Cascading deletes remove the
// token history once the family's absolute lifetime ends.
func (repository *TokenRepository) DeleteExpiredRefreshTokenFamilies(ctx context.Context, batchSize int) error {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    _, err := repository.db.ExecContext(ctx, `
        DELETE FROM auth_refresh_token_families WHERE id IN (
            SELECT id FROM auth_refresh_token_families WHERE expires_at <= statement_timestamp()
            ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
        )
    `, batchSize)
    return err
}
