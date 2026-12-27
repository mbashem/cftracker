package routes

import (
	"github.com/gin-gonic/gin"
	"github.com/mbashem/cftracker/backend/internal/auth"
	"github.com/mbashem/cftracker/backend/internal/health"
	"github.com/mbashem/cftracker/backend/internal/limits"
	"github.com/mbashem/cftracker/backend/internal/lists"
	"github.com/mbashem/cftracker/backend/internal/middlewares"
	"github.com/mbashem/cftracker/backend/internal/problems"
	"github.com/mbashem/cftracker/backend/internal/ratelimit"
	"github.com/mbashem/cftracker/backend/internal/users"
)

type Dependencies struct {
	Health     *health.API
	Auth       *auth.AuthHandler
	Users      *users.API
	Lists      *lists.API
	Problems   *problems.API
	RateLimits *ratelimit.Service
}

func RegisterRoutes(server *gin.Engine, dependencies Dependencies) {
	health.RegisterRoutes(server, dependencies.Health)
	authentication := server.Group("")
	protected := server.Group("/api/v1", middlewares.Authenticate)
	if dependencies.RateLimits != nil {
		authentication.Use(middlewares.LimitAuthentication(dependencies.RateLimits))
		protected.Use(middlewares.LimitUser(dependencies.RateLimits))
	}
	// Reject unauthorized and rate-limited requests before allocating body buffers.
	limitBody := middlewares.LimitRequestBody(limits.RequestBodyBytes)
	authentication.Use(limitBody)
	standard := protected.Group("", limitBody)
	auth.RegisterRoutes(authentication, dependencies.Auth)
	standard.POST("/auth/logout-all", dependencies.Auth.LogoutAll)
	users.RegisterRoutes(standard, dependencies.Users)
	lists.RegisterRoutes(protected, dependencies.Lists)
	problems.RegisterRoutes(standard, dependencies.Problems)
}
