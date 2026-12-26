package users

import (
	"strings"
	"sync"
	"time"
)

// VerificationTokenStore intentionally keeps one-hour verification tokens in
// process memory. The app currently runs as a single instance, and losing a
// pending token on restart is an accepted tradeoff. Use shared storage before
// running multiple backend instances.
//
// Expired tokens are removed only when the same user/handle pair is read again;
// repeatedly changing handles can leave entries allocated until process restart.
// We accept this retention for the expected small user base and keep cleanup
// simple for now. Revisit expiration cleanup and per-user limits if usage grows.
type VerificationTokenStore struct {
	mu     sync.Mutex
	tokens map[verificationTokenKey]verificationToken
}

type verificationTokenKey struct {
	userID int64
	handle string
}

type verificationToken struct {
	value     string
	expiresAt time.Time
}

func NewVerificationTokenStore() *VerificationTokenStore {
	return &VerificationTokenStore{
		tokens: make(map[verificationTokenKey]verificationToken),
	}
}

// SetToken stores a proof for one user and handle with an expiration time.
func (store *VerificationTokenStore) SetToken(userID int64, handle string, token string, duration time.Duration) {
	store.mu.Lock()
	defer store.mu.Unlock()
	key := verificationTokenKey{userID, strings.ToLower(handle)}

	store.tokens[key] = verificationToken{
		value:     token,
		expiresAt: time.Now().Add(duration),
	}
}

// GetToken retrieves the proof for the selected user and handle.
func (store *VerificationTokenStore) GetToken(userID int64, handle string) (string, bool) {
	store.mu.Lock()
	defer store.mu.Unlock()
	return store.getTokenLocked(verificationTokenKey{userID, strings.ToLower(handle)})
}

// GetOrCreateToken returns the same unexpired challenge to concurrent callers for one account and handle.
func (store *VerificationTokenStore) GetOrCreateToken(userID int64, handle string, duration time.Duration, generate func() (string, error)) (string, error) {
	// Generate a candidate outside the lock and keep any unexpired challenge already stored.
	token, err := generate()
	store.mu.Lock()
	defer store.mu.Unlock()
	key := verificationTokenKey{userID, strings.ToLower(handle)}
	if existing, found := store.getTokenLocked(key); found {
		return existing, nil
	}
	if err != nil {
		return "", err
	}
	store.tokens[key] = verificationToken{value: token, expiresAt: time.Now().Add(duration)}
	return token, nil
}

// getTokenLocked requires the store mutex because it may delete an expired token.
func (store *VerificationTokenStore) getTokenLocked(key verificationTokenKey) (string, bool) {
	token, exists := store.tokens[key]
	if !exists {
		return "", false
	}

	if time.Now().After(token.expiresAt) {
		delete(store.tokens, key)
		return "", false
	}

	return token.value, true
}

// DeleteToken removes only the proof for the selected user and handle.
func (store *VerificationTokenStore) DeleteToken(userID int64, handle string) {
	store.mu.Lock()
	defer store.mu.Unlock()
	key := verificationTokenKey{userID, strings.ToLower(handle)}

	delete(store.tokens, key)
}
