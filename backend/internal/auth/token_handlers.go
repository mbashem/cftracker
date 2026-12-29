package auth

import (
    "context"
    "encoding/base64"
    "errors"
    "log"
    "net/http"

    "github.com/gin-gonic/gin"
    "github.com/mbashem/cftracker/backend/internal/middlewares"
    "github.com/mbashem/cftracker/backend/internal/utils"
)

type TokenManager interface {
    IssueTokenPair(context.Context, int64) (TokenPair, error)
    RotateTokenPair(context.Context, string) (TokenPair, error)
    RevokeRefreshTokenFamily(context.Context, string) error
    RevokeUserRefreshTokens(context.Context, int64) error
}

func (handler *AuthHandler) Refresh(context *gin.Context) {
    token, valid := readRefreshToken(context)
    if !valid {
        return
    }
    pair, err := handler.tokens.RotateTokenPair(context.Request.Context(), token)
    if err != nil {
        writeTokenError(context, err, "Failed to rotate tokens")
        return
    }
    context.JSON(http.StatusOK, pair)
}

func (handler *AuthHandler) Logout(context *gin.Context) {
    token, valid := readRefreshToken(context)
    if !valid {
        return
    }
    if err := handler.tokens.RevokeRefreshTokenFamily(context.Request.Context(), token); err != nil {
        writeTokenError(context, err, "Failed to revoke refresh token family")
        return
    }
    context.Status(http.StatusNoContent)
}

func (handler *AuthHandler) LogoutAll(context *gin.Context) {
    context.Header("Cache-Control", "no-store")
    if err := handler.tokens.RevokeUserRefreshTokens(context.Request.Context(), context.GetInt64(middlewares.UserIdKey)); err != nil {
        writeTokenError(context, err, "Failed to revoke refresh tokens")
        return
    }
    context.Status(http.StatusNoContent)
}

func readRefreshToken(context *gin.Context) (string, bool) {
    context.Header("Cache-Control", "no-store")
    var request struct {
        RefreshToken string `json:"refreshToken"`
    }
    if err := utils.DecodeJSON(context.Request.Body, &request); err == nil &&
        len(request.RefreshToken) == base64.RawURLEncoding.EncodedLen(refreshTokenBytes) {
        decoded, err := base64.RawURLEncoding.Strict().DecodeString(request.RefreshToken)
        if err == nil && len(decoded) == refreshTokenBytes {
            return request.RefreshToken, true
        }
    }
    context.JSON(http.StatusBadRequest, gin.H{"error": "Invalid refresh token request", "code": "INVALID_REQUEST"})
    return "", false
}

func writeTokenError(context *gin.Context, err error, failureMessage API_MESSAGE) {
    status, message, code := http.StatusInternalServerError, string(failureMessage), "INTERNAL_ERROR"
    switch {
    case errors.Is(err, ErrInvalidRefreshToken):
        status, message, code = http.StatusUnauthorized, "Invalid refresh token", "INVALID_REFRESH_TOKEN"
    case errors.Is(err, ErrRefreshTokenExpired):
        status, message, code = http.StatusUnauthorized, "Refresh token expired", "REFRESH_TOKEN_EXPIRED"
    case errors.Is(err, ErrRefreshTokenRevoked):
        status, message, code = http.StatusUnauthorized, "Refresh token revoked", "REFRESH_TOKEN_REVOKED"
    default:
        log.Printf("%s: error_type=%T", failureMessage, err)
    }
    context.JSON(status, gin.H{"error": message, "code": code})
}
