package auth

import (
    "context"
    "database/sql"
    "errors"
    "time"
)

type SessionRepository struct {
    db      *sql.DB
    timeout time.Duration
}

func NewSessionRepository(db *sql.DB, timeout time.Duration) *SessionRepository {
    return &SessionRepository{db: db, timeout: timeout}
}

type sessionGrant struct {
    sessionID        string
    userID           int64
    issuedAt         time.Time
    refreshExpiresAt time.Time
}

type issueTokenPair func(sessionGrant) (TokenPair, error)

func (repository *SessionRepository) create(ctx context.Context, userID int64, tokenHash []byte, sessionTTL, refreshTTL time.Duration, issue issueTokenPair) (TokenPair, error) {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    tx, err := repository.db.BeginTx(ctx, nil)
    if err != nil {
        return TokenPair{}, err
    }
    defer tx.Rollback()

    // Serialize session creation with logout-all for the same account.
    if err := lockSessionOwner(ctx, tx, userID); err != nil {
        return TokenPair{}, err
    }
    now := time.Now()
    grant := sessionGrant{userID: userID, issuedAt: now, refreshExpiresAt: now.Add(refreshTTL)}
    err = tx.QueryRowContext(ctx, `
        INSERT INTO auth_sessions (user_id, created_at, last_used_at, expires_at)
        VALUES ($1, $2, $2, $3) RETURNING id
    `, userID, now, now.Add(sessionTTL)).Scan(&grant.sessionID)
    if err != nil {
        return TokenPair{}, err
    }
    return commitTokenPair(ctx, tx, grant, tokenHash, issue)
}

func (repository *SessionRepository) rotate(ctx context.Context, currentHash, nextHash []byte, refreshTTL time.Duration, issue issueTokenPair) (TokenPair, error) {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    tx, err := repository.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
    if err != nil {
        return TokenPair{}, err
    }
    defer tx.Rollback()

    var grant sessionGrant
    var sessionExpiresAt time.Time
    var revoked bool
    // Lock the session first. Read token state in a fresh snapshot after acquiring
    // the lock so a waiter sees any rotation committed by the lock's prior owner.
    err = tx.QueryRowContext(ctx, `
        SELECT id, user_id, expires_at, revoked_at IS NOT NULL
        FROM auth_sessions
        WHERE id = (SELECT session_id FROM auth_refresh_tokens WHERE token_hash = $1)
        FOR UPDATE
    `, currentHash).Scan(&grant.sessionID, &grant.userID, &sessionExpiresAt, &revoked)
    if errors.Is(err, sql.ErrNoRows) {
        return TokenPair{}, errInvalidRefreshToken
    }
    if err != nil {
        return TokenPair{}, err
    }
    now := time.Now()
    if revoked {
        return TokenPair{}, errSessionRevoked
    }
    if !now.Before(sessionExpiresAt) {
        return TokenPair{}, errSessionExpired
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
        if _, err := tx.ExecContext(ctx, "UPDATE auth_sessions SET revoked_at = $2 WHERE id = $1", grant.sessionID, now); err != nil {
            return TokenPair{}, err
        }
        // Persist revocation before returning the generic invalid-credential error.
        if err := tx.Commit(); err != nil {
            return TokenPair{}, err
        }
        return TokenPair{}, errInvalidRefreshToken
    }
    if !now.Before(tokenExpiresAt) {
        return TokenPair{}, errSessionExpired
    }
    if _, err := tx.ExecContext(ctx, "UPDATE auth_refresh_tokens SET used_at = $2 WHERE token_hash = $1", currentHash, now); err != nil {
        return TokenPair{}, err
    }
    if _, err := tx.ExecContext(ctx, "UPDATE auth_sessions SET last_used_at = $2 WHERE id = $1", grant.sessionID, now); err != nil {
        return TokenPair{}, err
    }
    grant.issuedAt = now
    grant.refreshExpiresAt = now.Add(refreshTTL)
    if sessionExpiresAt.Before(grant.refreshExpiresAt) {
        grant.refreshExpiresAt = sessionExpiresAt
    }
    return commitTokenPair(ctx, tx, grant, nextHash, issue)
}

func commitTokenPair(ctx context.Context, tx *sql.Tx, grant sessionGrant, tokenHash []byte, issue issueTokenPair) (TokenPair, error) {
    if _, err := tx.ExecContext(ctx, `
        INSERT INTO auth_refresh_tokens (token_hash, session_id, created_at, expires_at)
        VALUES ($1, $2, $3, $4)
    `, tokenHash, grant.sessionID, grant.issuedAt, grant.refreshExpiresAt); err != nil {
        return TokenPair{}, err
    }
    pair, err := issue(grant)
    if err != nil {
        return TokenPair{}, err
    }
    // Return credentials only after both token and session changes are durable.
    if err := tx.Commit(); err != nil {
        return TokenPair{}, err
    }
    return pair, nil
}

func lockSessionOwner(ctx context.Context, tx *sql.Tx, userID int64) error {
    var lockedUserID int64
    return tx.QueryRowContext(ctx, "SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE", userID).Scan(&lockedUserID)
}

func (repository *SessionRepository) revoke(ctx context.Context, tokenHash []byte) error {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    // A rotated token can still identify its session for logout racing renewal.
    _, err := repository.db.ExecContext(ctx, `
        UPDATE auth_sessions SET revoked_at = clock_timestamp()
        WHERE id = (SELECT session_id FROM auth_refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL
    `, tokenHash)
    return err
}

func (repository *SessionRepository) revokeAll(ctx context.Context, userID int64) error {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    tx, err := repository.db.BeginTx(ctx, nil)
    if err != nil {
        return err
    }
    defer tx.Rollback()
    if err := lockSessionOwner(ctx, tx, userID); err != nil {
        if errors.Is(err, sql.ErrNoRows) {
            return nil
        }
        return err
    }
    if _, err := tx.ExecContext(ctx, `
        UPDATE auth_sessions SET revoked_at = clock_timestamp()
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > statement_timestamp()
    `, userID); err != nil {
        return err
    }
    return tx.Commit()
}

// DeleteExpiredSessions removes one bounded batch. Cascading deletes remove the
// entire token history only after the session can no longer be refreshed.
func (repository *SessionRepository) DeleteExpiredSessions(ctx context.Context, batchSize int) error {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    _, err := repository.db.ExecContext(ctx, `
        DELETE FROM auth_sessions WHERE id IN (
            SELECT id FROM auth_sessions WHERE expires_at <= statement_timestamp()
            ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
        )
    `, batchSize)
    return err
}
