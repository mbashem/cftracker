package configs

import (
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

type EnvKey string

const (
	GITHUB_CLIENT_ID         EnvKey = "GITHUB_CLIENT_ID"
	GITHUB_CLIENT_SECRET     EnvKey = "GITHUB_CLIENT_SECRET"
	DATABASE_URL             EnvKey = "DATABASE_URL"
	DATABASE_TIMEOUT         EnvKey = "DATABASE_TIMEOUT"
	JWT_SECRET               EnvKey = "JWT_SECRET"
	JWT_TTL                  EnvKey = "JWT_TTL"
	REFRESH_TOKEN_TTL        EnvKey = "REFRESH_TOKEN_TTL"
	REFRESH_TOKEN_FAMILY_TTL EnvKey = "REFRESH_TOKEN_FAMILY_TTL"
	JWT_ACTIVE_KEY_IDS       EnvKey = "JWT_ACTIVE_KEY_IDS"
	JWT_KEYS                 EnvKey = "JWT_KEYS"
	CORS_ALLOWED_ORIGINS     EnvKey = "CORS_ALLOWED_ORIGINS"
	PORT                     EnvKey = "PORT"
	EXTERNAL_API_TIMEOUT     EnvKey = "EXTERNAL_API_TIMEOUT"
	API_RATE_PER_MINUTE      EnvKey = "API_RATE_PER_MINUTE"
	WRITE_RATE_PER_MINUTE    EnvKey = "WRITE_RATE_PER_MINUTE"
	AUTH_RATE_PER_MINUTE     EnvKey = "AUTH_RATE_PER_MINUTE"
	CODEFORCES_COOLDOWN      EnvKey = "CODEFORCES_COOLDOWN"
	TRUSTED_PROXIES          EnvKey = "TRUSTED_PROXIES"
)

const (
	DefaultExternalAPITimeout    = 10 * time.Second
	DefaultDatabaseTimeout       = 5 * time.Second
	DefaultPort                  = 8080
	MinimumJWTSecretLength       = 32
	DefaultJWTTTL                = 24 * time.Hour
	DefaultRefreshTokenTTL       = 30 * 24 * time.Hour
	DefaultRefreshTokenFamilyTTL = 90 * 24 * time.Hour
)

type Config struct {
	GitHubClientID        string
	GitHubClientSecret    string
	DatabaseURL           string
	JWTSecret             string
	JWTTTL                time.Duration
	RefreshTokenTTL       time.Duration
	RefreshTokenFamilyTTL time.Duration
	JWTActiveKeyIDs       []string
	JWTKeys               map[string]string
	CORSAllowedOrigins    []string
	Port                  int
	ExternalAPITimeout    time.Duration
	DatabaseTimeout       time.Duration
	APIRatePerMinute      int
	WriteRatePerMinute    int
	AuthRatePerMinute     int
	CodeforcesCooldown    time.Duration
	TrustedProxies        []string
	HTTPServer            HTTPServerConfig
}

func Load() (Config, error) {
	if err := loadLocalEnv(); err != nil {
		return Config{}, err
	}

	config := Config{
		GitHubClientID:     getEnv(GITHUB_CLIENT_ID),
		GitHubClientSecret: getEnv(GITHUB_CLIENT_SECRET),
		DatabaseURL:        getEnv(DATABASE_URL),
		JWTSecret:          getEnv(JWT_SECRET),
	}

	var validationErrors []error
	requireValue(GITHUB_CLIENT_ID, config.GitHubClientID, &validationErrors)
	requireValue(GITHUB_CLIENT_SECRET, config.GitHubClientSecret, &validationErrors)
	requireValue(DATABASE_URL, config.DatabaseURL, &validationErrors)
	if getEnv(JWT_KEYS) == "" {
		requireValue(JWT_SECRET, config.JWTSecret, &validationErrors)
	}

	if config.JWTSecret != "" && len([]byte(config.JWTSecret)) < MinimumJWTSecretLength {
		validationErrors = append(validationErrors, fmt.Errorf(
			"%s must be at least %d bytes",
			JWT_SECRET,
			MinimumJWTSecretLength,
		))
	}

	config.CORSAllowedOrigins = parseAllowedOrigins(getEnv(CORS_ALLOWED_ORIGINS))
	if len(config.CORSAllowedOrigins) == 0 {
		validationErrors = append(validationErrors, fmt.Errorf("%s must contain at least one valid HTTP or HTTPS origin", CORS_ALLOWED_ORIGINS))
	}

	var err error
	config.JWTKeys, config.JWTActiveKeyIDs, err = loadJWTKeys(config.JWTSecret)
	if err != nil {
		validationErrors = append(validationErrors, err)
	}
	config.JWTTTL, err = parseTimeout(JWT_TTL, getEnv(JWT_TTL), DefaultJWTTTL)
	if err != nil {
		validationErrors = append(validationErrors, err)
	} else if config.JWTTTL < time.Second {
		// JWT expiration is encoded in whole seconds.
		validationErrors = append(validationErrors, fmt.Errorf("%s must be at least one second", JWT_TTL))
	}
	config.RefreshTokenTTL, err = parseTimeout(REFRESH_TOKEN_TTL, getEnv(REFRESH_TOKEN_TTL), DefaultRefreshTokenTTL)
	if err != nil {
		validationErrors = append(validationErrors, err)
	}
	config.RefreshTokenFamilyTTL, err = parseTimeout(REFRESH_TOKEN_FAMILY_TTL, getEnv(REFRESH_TOKEN_FAMILY_TTL), DefaultRefreshTokenFamilyTTL)
	if err != nil {
		validationErrors = append(validationErrors, err)
	}
	if config.RefreshTokenTTL <= config.JWTTTL || config.RefreshTokenFamilyTTL < config.RefreshTokenTTL {
		validationErrors = append(validationErrors, errors.New("JWT_TTL must be shorter than REFRESH_TOKEN_TTL, which must not exceed REFRESH_TOKEN_FAMILY_TTL"))
	}
	config.HTTPServer, err = loadHTTPServerConfig()
	if err != nil {
		validationErrors = append(validationErrors, err)
	}
	config.Port, err = parsePort(getEnv(PORT))
	if err != nil {
		validationErrors = append(validationErrors, err)
	}

	config.ExternalAPITimeout, err = parseExternalAPITimeout(getEnv(EXTERNAL_API_TIMEOUT))
	if err != nil {
		validationErrors = append(validationErrors, err)
	}
	config.DatabaseTimeout, err = parseTimeout(DATABASE_TIMEOUT, getEnv(DATABASE_TIMEOUT), DefaultDatabaseTimeout)
	if err != nil {
		validationErrors = append(validationErrors, err)
	}
	for _, setting := range []struct {
		key          EnvKey
		defaultValue int
		target       *int
	}{
		{API_RATE_PER_MINUTE, 60, &config.APIRatePerMinute},
		{WRITE_RATE_PER_MINUTE, 30, &config.WriteRatePerMinute},
		{AUTH_RATE_PER_MINUTE, 10, &config.AuthRatePerMinute},
	} {
		*setting.target, err = parsePositiveInteger(setting.key, getEnv(setting.key), setting.defaultValue)
		if err != nil {
			validationErrors = append(validationErrors, err)
		}
	}
	config.CodeforcesCooldown, err = parseTimeout(CODEFORCES_COOLDOWN, getEnv(CODEFORCES_COOLDOWN), time.Minute)
	if err != nil {
		validationErrors = append(validationErrors, err)
	}
	if proxies := getEnv(TRUSTED_PROXIES); proxies != "" {
		for _, proxy := range strings.Split(proxies, ",") {
			config.TrustedProxies = append(config.TrustedProxies, strings.TrimSpace(proxy))
		}
	}

	return config, errors.Join(validationErrors...)
}

func LoadDatabaseURL() (string, error) {
	if err := loadLocalEnv(); err != nil {
		return "", err
	}
	return getEnv(DATABASE_URL), nil
}

func parsePositiveInteger(envKey EnvKey, value string, fallback int) (int, error) {
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed <= 0 {
		return fallback, fmt.Errorf("%s must be a positive integer", envKey)
	}
	return parsed, nil
}

func loadLocalEnv() error {
	if _, err := os.Stat(".env"); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("inspect .env: %w", err)
	}

	if err := godotenv.Load(); err != nil {
		return fmt.Errorf("load .env: %w", err)
	}
	return nil
}

func getEnv(key EnvKey) string {
	return strings.TrimSpace(os.Getenv(string(key)))
}

func requireValue(key EnvKey, value string, validationErrors *[]error) {
	if value == "" {
		*validationErrors = append(*validationErrors, fmt.Errorf("%s is required", key))
	}
}

func parseAllowedOrigins(value string) []string {
	origins := make([]string, 0)
	if value == "" {
		log.Printf("%s is empty", CORS_ALLOWED_ORIGINS)
		log.Printf("Valid CORS origins: %v", origins)
		return origins
	}

	seen := make(map[string]struct{})
	for _, value := range strings.Split(value, ",") {
		origin := strings.TrimSuffix(strings.TrimSpace(value), "/")
		if origin == "" {
			log.Printf("%s contains an empty origin; skipping it", CORS_ALLOWED_ORIGINS)
			continue
		}
		if err := validateHTTPURL(CORS_ALLOWED_ORIGINS, origin); err != nil {
			log.Printf("Invalid CORS origin %q: %v; skipping it", origin, err)
			continue
		}

		parsedOrigin, _ := url.Parse(origin)
		if parsedOrigin.Path != "" || parsedOrigin.RawQuery != "" || parsedOrigin.Fragment != "" || parsedOrigin.User != nil {
			log.Printf("Invalid CORS origin %q: paths, queries, fragments, and credentials are not allowed; skipping it", origin)
			continue
		}
		// URL parsing normalizes the scheme; CORS validates its literal prefix.
		origin = parsedOrigin.String()
		if _, found := seen[origin]; found {
			log.Printf("Duplicate CORS origin %q; skipping it", origin)
			continue
		}
		seen[origin] = struct{}{}
		origins = append(origins, origin)
	}
	log.Printf("Valid CORS origins: %v", origins)
	return origins
}

func validateHTTPURL(key EnvKey, value string) error {
	parsedURL, err := url.Parse(value)
	if err != nil || parsedURL.Host == "" || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") {
		return fmt.Errorf("%s must be a valid HTTP or HTTPS URL", key)
	}
	return nil
}

func parsePort(value string) (int, error) {
	if value == "" {
		return DefaultPort, nil
	}

	port, err := strconv.Atoi(value)
	if err != nil {
		return DefaultPort, fmt.Errorf("%s must be an integer", PORT)
	}
	return port, nil
}

func parseExternalAPITimeout(value string) (time.Duration, error) {
	return parseTimeout(EXTERNAL_API_TIMEOUT, value, DefaultExternalAPITimeout)
}

func parseTimeout(key EnvKey, value string, defaultTimeout time.Duration) (time.Duration, error) {
	if value == "" {
		return defaultTimeout, nil
	}

	timeout, err := time.ParseDuration(value)
	if err != nil {
		return defaultTimeout, fmt.Errorf("%s must be a valid duration: %w", key, err)
	}
	if timeout <= 0 {
		return defaultTimeout, fmt.Errorf("%s must be greater than zero", key)
	}

	return timeout, nil
}
