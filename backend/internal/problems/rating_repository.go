package problems

import (
    "context"
    "database/sql"
    "time"
)

type myRatingRepository struct {
    db      *sql.DB
    timeout time.Duration
}

func NewMyRatingRepository(db *sql.DB, timeout time.Duration) *myRatingRepository {
    return &myRatingRepository{db: db, timeout: timeout}
}

// SetProblemRating saves or clears one account's rating independently of list membership.
func (repository *myRatingRepository) SetProblemRating(ctx context.Context, userID int64, problemID string, rating *int64) error {
    ctx, cancel := context.WithTimeout(ctx, repository.timeout)
    defer cancel()
    if rating == nil {
        _, err := repository.db.ExecContext(ctx, `DELETE FROM user_problem_ratings WHERE user_id = $1 AND problem_id = $2`, userID, problemID)
        return err
    }
    _, err := repository.db.ExecContext(ctx, `
        INSERT INTO user_problem_ratings (user_id, problem_id, rating) VALUES ($1, $2, $3)
        ON CONFLICT (user_id, problem_id) DO UPDATE SET rating = EXCLUDED.rating`, userID, problemID, *rating)
    return err
}
