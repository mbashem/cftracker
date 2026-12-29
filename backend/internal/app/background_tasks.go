package app

import (
    "context"
    "database/sql"
    "log"
    "time"

    "github.com/mbashem/cftracker/backend/configs"
    "github.com/mbashem/cftracker/backend/internal/auth"
)

const (
    refreshTokenCleanupInterval  = 30 * time.Minute
    refreshTokenCleanupBatchSize = 100
)

// StartBackgroundTasks starts periodic application work. Stop and wait for it
// before closing the database.
func StartBackgroundTasks(ctx context.Context, config configs.Config, database *sql.DB) func() {
    taskContext, cancel := context.WithCancel(ctx)
    completed := make(chan struct{})
    repository := auth.NewTokenRepository(database, config.DatabaseTimeout)
    go func() {
        defer close(completed)
        cleanExpiredRefreshTokens(taskContext, repository)
    }()
    return func() {
        cancel()
        <-completed
    }
}

func cleanExpiredRefreshTokens(ctx context.Context, repository *auth.TokenRepository) {
    ticker := time.NewTicker(refreshTokenCleanupInterval)
    defer ticker.Stop()
    for {
        select {
        case <-ctx.Done():
            return
        case <-ticker.C:
            if err := repository.DeleteExpiredRefreshTokenFamilies(ctx, refreshTokenCleanupBatchSize); err != nil && ctx.Err() == nil {
                log.Printf("Failed to delete expired refresh token families: error_type=%T", err)
            }
        }
    }
}
