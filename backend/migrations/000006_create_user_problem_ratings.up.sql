INSERT INTO migration_meta.table_migrations (table_name, rollback_version)
VALUES ('user_problem_ratings', 5)
ON CONFLICT (table_name) DO UPDATE
SET rollback_version = EXCLUDED.rollback_version;

CREATE TABLE user_problem_ratings (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    problem_id VARCHAR(100) NOT NULL CHECK (problem_id <> '' AND position('/' IN problem_id) = 0),
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 800 AND 3500 AND rating % 100 = 0),
    PRIMARY KEY (user_id, problem_id)
);
