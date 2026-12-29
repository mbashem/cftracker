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
    ErrInvalidRefreshToken = errors.New("invalid refresh token")
    ErrRefreshTokenExpired = errors.New("refresh token expired")
    ErrRefreshTokenRevoked = errors.New("refresh token revoked")
)

type TokenPair struct {
    AccessToken      string `json:"accessToken"`
    RefreshToken     string `json:"refreshToken"`
    TokenType        string `json:"tokenType"`
    ExpiresIn        int64  `json:"expiresIn"`
    RefreshExpiresIn int64  `json:"refreshExpiresIn"`
}

type TokenService struct {
    repository *TokenRepository
    refreshTTL time.Duration
    familyTTL  time.Duration
}

func NewTokenService(repository *TokenRepository, refreshTTL, familyTTL time.Duration) *TokenService {
    return &TokenService{repository: repository, refreshTTL: refreshTTL, familyTTL: familyTTL}
}

func (service *TokenService) IssueTokenPair(ctx context.Context, userID int64) (TokenPair, error) {
    token, hash := newRefreshToken()
    return service.repository.create(ctx, userID, hash, service.familyTTL, service.refreshTTL, token.issuer())
}

// RotateTokenPair issues a new access JWT and replaces the supplied refresh token.
func (service *TokenService) RotateTokenPair(ctx context.Context, currentRefreshToken string) (TokenPair, error) {
    token, hash := newRefreshToken()
    return service.repository.rotateRefreshToken(ctx, refreshToken(currentRefreshToken).hash(), hash, service.refreshTTL, token.issuer())
}

func (service *TokenService) RevokeRefreshTokenFamily(ctx context.Context, token string) error {
    return service.repository.revoke(ctx, refreshToken(token).hash())
}

func (service *TokenService) RevokeUserRefreshTokens(ctx context.Context, userID int64) error {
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
    return func(grant tokenGrant) (TokenPair, error) {
        accessToken, expiresIn, err := utils.GenerateAccessToken(grant.userID, grant.familyID, grant.issuedAt)
        if err != nil {
            return TokenPair{}, err
        }
        return TokenPair{
            AccessToken: accessToken, RefreshToken: string(token), TokenType: "Bearer",
            ExpiresIn: expiresIn, RefreshExpiresIn: int64(grant.refreshExpiresAt.Sub(grant.issuedAt) / time.Second),
        }, nil
    }
}
