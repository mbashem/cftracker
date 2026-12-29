package auth

import "github.com/gin-gonic/gin"

func RegisterRoutes(server gin.IRouter, handler *AuthHandler) {
	server.GET("/v1/auth/github/login", handler.GitHubLogin)
	server.GET("/v1/auth/github/callback", handler.GitHubCallback)
	server.GET("/api/v1/auth/github/login", handler.GitHubLogin)
	server.GET("/api/v1/auth/github/callback", handler.GitHubCallback)

	// These handlers authenticate the refresh credential even after the access JWT expires.
	server.POST("/api/v1/auth/refresh", handler.Refresh)
	server.POST("/api/v1/auth/logout", handler.Logout)
}

// RegisterAccessTokenRoutes mounts operations that require bearer authentication.
func RegisterAccessTokenRoutes(server gin.IRouter, handler *AuthHandler) {
	server.POST("/auth/logout-all", handler.LogoutAll)
}
