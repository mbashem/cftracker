package auth

import (
    "context"
    "encoding/base64"
    "encoding/json"
    "errors"
    "io"
    "log"
    "net/http"

    "github.com/gin-gonic/gin"
    "github.com/mbashem/cftracker/backend/internal/middlewares"
)

type SessionManager interface {
    CreateSession(context.Context, int64) (TokenPair, error)
    RefreshSession(context.Context, string) (TokenPair, error)
    RevokeSession(context.Context, string) error
    RevokeAllSessions(context.Context, int64) error
}

func (handler *AuthHandler) Refresh(context *gin.Context) {
    token, valid := readRefreshToken(context)
    if !valid {
        return
    }
    pair, err := handler.sessions.RefreshSession(context.Request.Context(), token)
    if err != nil {
        writeSessionError(context, err, "Failed to refresh session")
        return
    }
    context.JSON(http.StatusOK, pair)
}

func (handler *AuthHandler) Logout(context *gin.Context) {
    token, valid := readRefreshToken(context)
    if !valid {
        return
    }
    if err := handler.sessions.RevokeSession(context.Request.Context(), token); err != nil {
        writeSessionError(context, err, "Failed to revoke session")
        return
    }
    context.Status(http.StatusNoContent)
}

func (handler *AuthHandler) LogoutAll(context *gin.Context) {
    context.Header("Cache-Control", "no-store")
    if err := handler.sessions.RevokeAllSessions(context.Request.Context(), context.GetInt64(middlewares.UserIdKey)); err != nil {
        writeSessionError(context, err, "Failed to revoke sessions")
        return
    }
    context.Status(http.StatusNoContent)
}

func readRefreshToken(context *gin.Context) (string, bool) {
    context.Header("Cache-Control", "no-store")
    var request struct {
        RefreshToken string `json:"refreshToken"`
    }
    decoder := json.NewDecoder(context.Request.Body)
    decoder.DisallowUnknownFields()
    if err := decoder.Decode(&request); err == nil && decoder.Decode(new(any)) == io.EOF &&
        len(request.RefreshToken) == base64.RawURLEncoding.EncodedLen(refreshTokenBytes) {
        decoded, err := base64.RawURLEncoding.Strict().DecodeString(request.RefreshToken)
        if err == nil && len(decoded) == refreshTokenBytes {
            return request.RefreshToken, true
        }
    }
    context.JSON(http.StatusBadRequest, gin.H{"error": "Invalid refresh token request", "code": "INVALID_REQUEST"})
    return "", false
}

func writeSessionError(context *gin.Context, err error, failureMessage API_MESSAGE) {
    status, message, code := http.StatusInternalServerError, string(failureMessage), "INTERNAL_ERROR"
    switch {
    case errors.Is(err, errInvalidRefreshToken):
        status, message, code = http.StatusUnauthorized, "Invalid refresh token", "INVALID_REFRESH_TOKEN"
    case errors.Is(err, errSessionExpired):
        status, message, code = http.StatusUnauthorized, "Session expired", "SESSION_EXPIRED"
    case errors.Is(err, errSessionRevoked):
        status, message, code = http.StatusUnauthorized, "Session revoked", "SESSION_REVOKED"
    default:
        log.Printf("%s: error_type=%T", failureMessage, err)
    }
    context.JSON(status, gin.H{"error": message, "code": code})
}
