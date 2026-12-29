package middlewares

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/mbashem/cftracker/backend/internal/utils"
)

const (
	UserIdKey = "userId"
)

func Authenticate(context *gin.Context) {
	token := context.Request.Header.Get("Authorization")
	if token == "" || !strings.HasPrefix(token, "Bearer ") {
		rejectAccessToken(context, "INVALID_ACCESS_TOKEN")
		return
	}

	token = strings.TrimPrefix(token, "Bearer ")

	userId, err := utils.VerifyToken(token)
	if err != nil {
		code := "INVALID_ACCESS_TOKEN"
		if errors.Is(err, utils.ErrAccessTokenExpired) {
			code = "ACCESS_TOKEN_EXPIRED"
		}
		rejectAccessToken(context, code)
		return
	}

	context.Set(UserIdKey, userId)

	context.Next()
}

func rejectAccessToken(context *gin.Context, code string) {
	context.Header("Cache-Control", "no-store")
	context.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized", "code": code})
}
