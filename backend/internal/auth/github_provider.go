package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"golang.org/x/oauth2"
)

const githubUserURL = "https://api.github.com/user"

var (
	ErrGitHubTokenExchange    = errors.New("github token exchange failed")
	ErrGitHubUserRequest      = errors.New("github user request failed")
	ErrGitHubRejectedResponse = errors.New("github rejected user request")
	ErrGitHubInvalidResponse  = errors.New("github returned an invalid user response")
)

type githubUserResponseError struct {
	cause  error
	status int
}

func (err *githubUserResponseError) Error() string { return err.cause.Error() }
func (err *githubUserResponseError) Unwrap() error { return err.cause }

func githubProviderStatus(err error) int {
	var exchangeError *oauth2.RetrieveError
	if errors.As(err, &exchangeError) && exchangeError.Response != nil {
		return exchangeError.Response.StatusCode
	}
	var userResponseError *githubUserResponseError
	if errors.As(err, &userResponseError) {
		return userResponseError.status
	}
	return 0
}

type GitHubProvider interface {
	AuthorizationURL(state string, redirectURL string) string
	Authenticate(context.Context, string, string) (*GitHubUser, error)
}

type GitHubClient struct {
	oauthConfig *oauth2.Config
	httpClient  *http.Client
	timeout     time.Duration
}

type GitHubUser struct {
	ID        int64  `json:"id"`
	Login     string `json:"login"`
	Email     string `json:"email"`
	AvatarURL string `json:"avatar_url"`
}

func NewGitHubClient(oauthConfig *oauth2.Config, httpClient *http.Client, timeout time.Duration) *GitHubClient {
	return &GitHubClient{
		oauthConfig: oauthConfig,
		httpClient:  httpClient,
		timeout:     timeout,
	}
}

func (client *GitHubClient) AuthorizationURL(state string, redirectURL string) string {
	config := *client.oauthConfig
	config.RedirectURL = redirectURL
	return config.AuthCodeURL(state)
}

func (client *GitHubClient) Authenticate(ctx context.Context, code string, redirectURL string) (*GitHubUser, error) {
	providerContext, cancel := context.WithTimeout(ctx, client.timeout)
	defer cancel()

	providerContext = context.WithValue(providerContext, oauth2.HTTPClient, client.httpClient)
	config := *client.oauthConfig
	config.RedirectURL = redirectURL
	token, err := config.Exchange(providerContext, code)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrGitHubTokenExchange, err)
	}

	request, err := http.NewRequestWithContext(providerContext, http.MethodGet, githubUserURL, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrGitHubUserRequest, err)
	}

	response, err := config.Client(providerContext, token).Do(request)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrGitHubUserRequest, err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		return nil, &githubUserResponseError{cause: ErrGitHubRejectedResponse, status: response.StatusCode}
	}

	var user GitHubUser
	if err := json.NewDecoder(response.Body).Decode(&user); err != nil {
		return nil, &githubUserResponseError{
			cause: fmt.Errorf("%w: %w", ErrGitHubInvalidResponse, err), status: response.StatusCode,
		}
	}

	return &user, nil
}
