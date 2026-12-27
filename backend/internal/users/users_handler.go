package users

import (
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	gonanoid "github.com/matoous/go-nanoid/v2"
	"github.com/mbashem/cftracker/backend/internal/middlewares"
	"github.com/mbashem/cftracker/backend/internal/ratelimit"
	"github.com/mbashem/cftracker/backend/internal/utils"
)

type API_MESSAGE string

const (
	staleCFVerification             API_MESSAGE = "Codeforces handle changed; please retry"
	invalidRequest                  API_MESSAGE = "Invalid request"
	failedToUpdateCFHandle          API_MESSAGE = "Failed to update CF Handle"
	cfHandleUpdated                 API_MESSAGE = "CF Handle updated"
	userAlreadyVerified             API_MESSAGE = "User is already verified"
	missingCFHandle                 API_MESSAGE = "Select a Codeforces handle before verifying."
	failedToGenerateToken           API_MESSAGE = "Failed to generate token"
	failedToCreateCodeforcesRequest API_MESSAGE = "Failed to make request object"
	failedToCallCodeforces          API_MESSAGE = "Failed to make request to CF"
	codeforcesRequestFailed         API_MESSAGE = "Codeforces request failed"
	failedToParseCodeforcesResponse API_MESSAGE = "Error parsing CF response"
	codeforcesUserNotFound          API_MESSAGE = "Codeforces user not found"
	invalidVerificationToken        API_MESSAGE = "Invalid token"
	failedToVerifyUser              API_MESSAGE = "Failed to verify user. Please try again later!"
	userVerified                    API_MESSAGE = "User verified"
	userNotFound                    API_MESSAGE = "User not found"
	failedToLoadUser                API_MESSAGE = "Failed to load user"
)

type API struct {
	userRepository     UserRepository
	tokens             *VerificationTokenStore
	codeforcesProvider CodeforcesProvider
	generateToken      func(int) (string, error)
	rateLimits         *ratelimit.Service
}

type APIOption func(*API)

func WithRateLimits(service *ratelimit.Service) APIOption {
	return func(api *API) { api.rateLimits = service }
}

// WithVerificationTokenGenerator supplies the source of ownership challenge values.
func WithVerificationTokenGenerator(generate func(int) (string, error)) APIOption {
	return func(api *API) { api.generateToken = generate }
}

func NewAPI(
	userRepository UserRepository,
	tokens *VerificationTokenStore,
	codeforcesProvider CodeforcesProvider,
	options ...APIOption,
) *API {
	if tokens == nil {
		tokens = NewVerificationTokenStore()
	}

	api := &API{
		userRepository:     userRepository,
		tokens:             tokens,
		codeforcesProvider: codeforcesProvider,
		generateToken: func(length int) (string, error) {
			return gonanoid.New(length)
		},
	}
	for _, option := range options {
		option(api)
	}
	return api
}

func (api *API) GetProfile(context *gin.Context) {
	user, err := api.userRepository.FindByID(context.Request.Context(), context.GetInt64(middlewares.UserIdKey))
	if err != nil {
		writeUserReadError(context, err)
		return
	}

	context.JSON(http.StatusOK, gin.H{"user": user})
}

func (api *API) UpdateCFHandle(context *gin.Context) {
	var request struct {
		CFHandle string `json:"cf_handle"`
	}
	if err := utils.DecodeJSON(context.Request.Body, &request); err != nil ||
		request.CFHandle == "" || utf8.RuneCountInString(request.CFHandle) > 255 {
		context.JSON(http.StatusBadRequest, gin.H{"error": invalidRequest})
		return
	}

	user, err := api.userRepository.FindByID(context.Request.Context(), context.GetInt64(middlewares.UserIdKey))
	if err != nil {
		writeUserReadError(context, err)
		return
	}

	request.CFHandle = strings.TrimSpace(request.CFHandle)
	if request.CFHandle == "" || strings.Contains(request.CFHandle, ";") {
		context.JSON(http.StatusBadRequest, gin.H{"error": invalidRequest})
		return
	}
	verifiedHandle := user.CFVerifiedHandle
	if verifiedHandle != "" && !strings.EqualFold(verifiedHandle, request.CFHandle) {
		if !api.allowCodeforces(context) {
			return
		}
		currentHandle, err := api.codeforcesProvider.GetCurrentHandle(context.Request.Context(), verifiedHandle)
		if err != nil {
			writeCodeforcesProviderError(context, err)
			return
		}
		if strings.EqualFold(currentHandle, request.CFHandle) {
			request.CFHandle = currentHandle
			verifiedHandle = currentHandle
		}
	}
	if err := api.userRepository.UpdateCFHandle(context.Request.Context(), user, request.CFHandle, verifiedHandle); err != nil {
		if errors.Is(err, ErrCFHandleChanged) {
			context.JSON(http.StatusConflict, gin.H{"error": staleCFVerification})
			return
		}
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToUpdateCFHandle})
		return
	}

	context.JSON(http.StatusOK, gin.H{"message": cfHandleUpdated})
}

func (api *API) GetCFVerificationToken(context *gin.Context) {
	context.Header("Cache-Control", "no-store")
	id := context.GetInt64(middlewares.UserIdKey)
	user, err := api.userRepository.FindByID(context.Request.Context(), id)
	if err != nil {
		writeUserReadError(context, err)
		return
	}

	if user.IsCFVerified() {
		context.JSON(http.StatusBadRequest, gin.H{"error": userAlreadyVerified})
		return
	}
	if strings.TrimSpace(user.CFHandle) == "" {
		context.JSON(http.StatusBadRequest, gin.H{"error": missingCFHandle})
		return
	}

	token, err := api.tokens.GetOrCreateToken(id, user.CFHandle, time.Hour, func() (string, error) {
		return api.generateToken(9)
	})
	if err != nil {
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToGenerateToken})
		return
	}

	context.JSON(http.StatusOK, gin.H{"token": token})
}

func (api *API) VerifyCFVerificationToken(context *gin.Context) {
	id := context.GetInt64(middlewares.UserIdKey)
	user, err := api.userRepository.FindByID(context.Request.Context(), id)
	if err != nil {
		writeUserReadError(context, err)
		return
	}

	if user.IsCFVerified() {
		context.JSON(http.StatusBadRequest, gin.H{"error": userAlreadyVerified})
		return
	}
	if strings.TrimSpace(user.CFHandle) == "" {
		context.JSON(http.StatusBadRequest, gin.H{"error": missingCFHandle})
		return
	}

	challenge, found := api.tokens.GetToken(id, user.CFHandle)
	if !found {
		context.JSON(http.StatusBadRequest, gin.H{"error": invalidVerificationToken})
		return
	}
	if !api.allowCodeforces(context) {
		return
	}
	verificationValue, err := api.codeforcesProvider.GetVerificationValue(
		context.Request.Context(),
		user.CFHandle,
	)
	if err != nil {
		writeCodeforcesProviderError(context, err)
		return
	}

	// The challenge can expire or be replaced while the provider request is in flight.
	storedToken, found := api.tokens.GetToken(id, user.CFHandle)
	if !found || storedToken != challenge || storedToken != verificationValue {
		context.JSON(http.StatusBadRequest, gin.H{"error": invalidVerificationToken})
		return
	}

	if err := api.userRepository.UpdateCFVerifiedHandle(context.Request.Context(), user, user.CFHandle); err != nil {
		if errors.Is(err, ErrCFHandleChanged) {
			context.JSON(http.StatusConflict, gin.H{"error": staleCFVerification})
			return
		}
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToVerifyUser})
		return
	}

	api.tokens.DeleteToken(id, user.CFHandle)
	context.JSON(http.StatusOK, gin.H{"message": userVerified})
}

func (api *API) allowCodeforces(context *gin.Context) bool {
	if api.rateLimits == nil {
		return true
	}
	identity := strconv.FormatInt(context.GetInt64(middlewares.UserIdKey), 10)
	allowed, retry := api.rateLimits.Allow(ratelimit.Codeforces, identity)
	if !allowed {
		ratelimit.Reject(context, retry)
	}
	return allowed
}

func writeUserReadError(context *gin.Context, err error) {
	if errors.Is(err, ErrUserNotFound) {
		context.JSON(http.StatusNotFound, gin.H{"error": userNotFound})
		return
	}
	context.JSON(http.StatusInternalServerError, gin.H{"error": failedToLoadUser})
}

func writeCodeforcesProviderError(context *gin.Context, err error) {
	log.Printf("Codeforces provider failed: %v", err)

	switch {
	case errors.Is(err, ErrCodeforcesRequestCreation):
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToCreateCodeforcesRequest})
	case errors.Is(err, ErrCodeforcesRequest):
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToCallCodeforces})
	case errors.Is(err, ErrCodeforcesRejectedResponse):
		context.JSON(http.StatusBadGateway, gin.H{"error": codeforcesRequestFailed})
	case errors.Is(err, ErrCodeforcesInvalidResponse):
		context.JSON(http.StatusBadGateway, gin.H{"error": failedToParseCodeforcesResponse})
	case errors.Is(err, ErrCodeforcesUserNotFound):
		context.JSON(http.StatusBadRequest, gin.H{"error": codeforcesUserNotFound})
	default:
		context.JSON(http.StatusInternalServerError, gin.H{"error": failedToCallCodeforces})
	}
}
