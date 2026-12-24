package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mbashem/cftracker/backend/internal/users"
	"github.com/mbashem/cftracker/backend/internal/utils"
)

type API_MESSAGE string

const (
	failedToExchangeToken      API_MESSAGE = "Failed to exchange token"
	failedToGetUserInfo        API_MESSAGE = "Failed to get user info"
	githubUserRequestFailed    API_MESSAGE = "GitHub user request failed"
	failedToDecodeUserInfo     API_MESSAGE = "Failed to decode user info"
	failedToSaveUser           API_MESSAGE = "Failed to save user"
	failedToLoadUser           API_MESSAGE = "Failed to load user"
	failedToUpdateUser         API_MESSAGE = "Failed to update user"
	failedToGenerateToken      API_MESSAGE = "Failed to generate token"
	failedToInitializeGitHub   API_MESSAGE = "Failed to initialize GitHub login"
	invalidGitHubOAuthState    API_MESSAGE = "Invalid GitHub OAuth state"
	githubOAuthStateCookieName             = "cftracker_github_oauth_state"
	githubOAuthStateLength                 = 32
	githubOAuthStateMaxAge                 = 10 * 60
)

type AuthHandler struct {
	githubProvider         GitHubProvider
	userRepository         users.AuthUserRepository
	generateState          func() (string, error)
	generateToken          func(email string, userID int64) (string, error)
	allowedFrontendOrigins []string
}

type HandlerOption func(*AuthHandler)

// WithOAuthStateGenerator supplies the source of login challenge values.
func WithOAuthStateGenerator(generate func() (string, error)) HandlerOption {
	return func(handler *AuthHandler) { handler.generateState = generate }
}

// WithSessionTokenGenerator supplies the session token signer.
func WithSessionTokenGenerator(generate func(string, int64) (string, error)) HandlerOption {
	return func(handler *AuthHandler) { handler.generateToken = generate }
}

func NewAuthHandler(githubProvider GitHubProvider, userRepository users.AuthUserRepository, options ...HandlerOption) *AuthHandler {
	handler := &AuthHandler{
		githubProvider: githubProvider,
		userRepository: userRepository,
		generateState:  generateGitHubOAuthState,
		generateToken:  utils.GenerateToken,
	}
	for _, option := range options {
		option(handler)
	}
	return handler
}

// GitHubLogin validates the frontend origin, then either acknowledges validate_only or starts cookie-bound OAuth.
func (handler *AuthHandler) GitHubLogin(context *gin.Context) {
	context.Header("Cache-Control", "no-store")
	redirectURL, valid := handler.frontendRedirectURL(context)
	if !valid {
		context.JSON(http.StatusBadRequest, gin.H{"error": "Invalid frontend origin"})
		return
	}
	if context.Query("validate_only") == "true" {
		// Let the frontend surface origin/CORS failures before navigating away.
		// Keep state-cookie creation on the subsequent top-level browser request.
		context.JSON(http.StatusOK, gin.H{"status": "ready"})
		return
	}
	state, err := handler.generateState()
	if err != nil {
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToInitializeGitHub})
		return
	}

	setGitHubOAuthStateCookie(context, state)
	url := handler.githubProvider.AuthorizationURL(state, redirectURL)
	context.Redirect(http.StatusTemporaryRedirect, url)
}

func (handler *AuthHandler) GitHubCallback(context *gin.Context) {
	context.Header("Cache-Control", "no-store")
	if !consumeGitHubOAuthState(context) {
		context.JSON(http.StatusBadRequest, gin.H{"error": invalidGitHubOAuthState})
		return
	}

	redirectURL, valid := handler.frontendRedirectURL(context)
	if !valid {
		context.JSON(http.StatusBadRequest, gin.H{"error": "Invalid frontend origin"})
		return
	}
	githubUser, err := handler.githubProvider.Authenticate(context.Request.Context(), context.Query("code"), redirectURL)
	if err != nil {
		writeGitHubProviderError(context, err)
		return
	}

	user, err := handler.userRepository.FindByGitHubID(context.Request.Context(), githubUser.ID)
	switch {
	case errors.Is(err, users.ErrUserNotFound):
		user = &users.User{
			GithubID:       githubUser.ID,
			GithubUserName: githubUser.Login,
			Email:          githubUser.Email,
			AvatarURL:      githubUser.AvatarURL,
		}
		if err := handler.userRepository.Save(context.Request.Context(), user); err != nil {
			context.JSON(http.StatusInternalServerError, gin.H{"error": failedToSaveUser})
			return
		}
	case err != nil:
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToLoadUser})
		return
	default:
		user.GithubUserName = githubUser.Login
		user.Email = githubUser.Email
		user.AvatarURL = githubUser.AvatarURL
		if err := handler.userRepository.Update(context.Request.Context(), user); err != nil {
			context.JSON(http.StatusInternalServerError, gin.H{"error": failedToUpdateUser})
			return
		}
	}

	jwtToken, err := handler.generateToken(githubUser.Email, user.ID)
	if err != nil {
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToGenerateToken})
		return
	}

	context.JSON(http.StatusOK, gin.H{"user": user, "token": jwtToken})
}

func generateGitHubOAuthState() (string, error) {
	state := make([]byte, githubOAuthStateLength)
	if _, err := rand.Read(state); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(state), nil
}

func consumeGitHubOAuthState(context *gin.Context) bool {
	storedState, err := context.Cookie(githubOAuthStateCookieName)
	providedState := context.Query("state")
	if err != nil || storedState == "" || providedState == "" ||
		subtle.ConstantTimeCompare([]byte(storedState), []byte(providedState)) != 1 {
		return false
	}
	deleteGitHubOAuthStateCookie(context)
	return true
}

func setGitHubOAuthStateCookie(context *gin.Context, state string) {
	writeGitHubOAuthStateCookie(context, state, githubOAuthStateMaxAge)
}

func deleteGitHubOAuthStateCookie(context *gin.Context) {
	writeGitHubOAuthStateCookie(context, "", -1)
}

func writeGitHubOAuthStateCookie(context *gin.Context, value string, maxAge int) {
	secure := requestUsesHTTPS(context.Request)
	sameSite := http.SameSiteLaxMode
	if secure {
		sameSite = http.SameSiteNoneMode
	}
	cookie := &http.Cookie{
		Name:     githubOAuthStateCookieName,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	}
	if maxAge < 0 {
		cookie.Expires = time.Unix(1, 0)
	}
	http.SetCookie(context.Writer, cookie)
}

func requestUsesHTTPS(request *http.Request) bool {
	return request.TLS != nil || strings.EqualFold(request.Header.Get("X-Forwarded-Proto"), "https")
}

func writeGitHubProviderError(context *gin.Context, err error) {
	category := "unknown_provider_failure"
	status := http.StatusInternalServerError
	message := failedToGetUserInfo
	switch {
	case errors.Is(err, ErrGitHubTokenExchange):
		category, message = "token_exchange_failed", failedToExchangeToken
	case errors.Is(err, ErrGitHubUserRequest):
		category = "user_request_failed"
	case errors.Is(err, ErrGitHubRejectedResponse):
		category, status, message = "user_request_rejected", http.StatusBadGateway, githubUserRequestFailed
	case errors.Is(err, ErrGitHubInvalidResponse):
		category, message = "invalid_user_response", failedToDecodeUserInfo
	}
	// Upstream errors can include response bodies. Log only selected metadata.
	if upstreamStatus := githubProviderStatus(err); upstreamStatus != 0 {
		log.Printf("GitHub provider failed: category=%s upstream_status=%d", category, upstreamStatus)
	} else {
		log.Printf("GitHub provider failed: category=%s", category)
	}
	context.JSON(status, gin.H{"error": message})
}
