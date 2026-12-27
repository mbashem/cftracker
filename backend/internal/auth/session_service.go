package auth

import (
    "context"
    "crypto/rand"
    "crypto/sha256"
    "encoding/base64"
    "errors"
    "time"

    "github.com/mbashem/cftracker/backend/internal/utils"
)

const refreshTokenBytes = 32

var (
    errInvalidRefreshToken = errors.New("invalid refresh token")
    errSessionExpired      = errors.New("session expired")
    errSessionRevoked      = errors.New("session revoked")
)

type TokenPair struct {
    AccessToken      string `json:"accessToken"`
    RefreshToken     string `json:"refreshToken"`
    TokenType        string `json:"tokenType"`
    ExpiresIn        int64  `json:"expiresIn"`
    RefreshExpiresIn int64  `json:"refreshExpiresIn"`
}

type SessionService struct {
    repository *SessionRepository
    refreshTTL time.Duration
    sessionTTL time.Duration
}

func NewSessionService(repository *SessionRepository, refreshTTL, sessionTTL time.Duration) *SessionService {
    return &SessionService{repository: repository, refreshTTL: refreshTTL, sessionTTL: sessionTTL}
}

func (service *SessionService) CreateSession(ctx context.Context, userID int64) (TokenPair, error) {
    token, hash := newRefreshToken()
    return service.repository.create(ctx, userID, hash, service.sessionTTL, service.refreshTTL, token.issuer())
}

func (service *SessionService) RefreshSession(ctx context.Context, currentToken string) (TokenPair, error) {
    token, hash := newRefreshToken()
    return service.repository.rotate(ctx, refreshToken(currentToken).hash(), hash, service.refreshTTL, token.issuer())
}

func (service *SessionService) RevokeSession(ctx context.Context, token string) error {
    return service.repository.revoke(ctx, refreshToken(token).hash())
}

func (service *SessionService) RevokeAllSessions(ctx context.Context, userID int64) error {
    return service.repository.revokeAll(ctx, userID)
}

type refreshToken string

func newRefreshToken() (refreshToken, []byte) {
    var secret [refreshTokenBytes]byte
    rand.Read(secret[:])
    token := refreshToken(base64.RawURLEncoding.EncodeToString(secret[:]))
    return token, token.hash()
}

func (token refreshToken) hash() []byte {
    digest := sha256.Sum256([]byte(token))
    return digest[:]
}

func (token refreshToken) issuer() issueTokenPair {
    return func(grant sessionGrant) (TokenPair, error) {
        accessToken, expiresIn, err := utils.GenerateAccessToken(grant.userID, grant.sessionID, grant.issuedAt)
        if err != nil {
            return TokenPair{}, err
        }
        return TokenPair{
            AccessToken: accessToken, RefreshToken: string(token), TokenType: "Bearer",
            ExpiresIn: expiresIn, RefreshExpiresIn: int64(grant.refreshExpiresAt.Sub(grant.issuedAt) / time.Second),
        }, nil
    }
}
