package items

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

var ErrListNotFound = errors.New("list not found")
var ErrItemNotFound = errors.New("item not found")

const listItemColumns = `list_items.problem_id, list_items.position, list_items.created_at,
	list_items.updated_at, list_items.status, list_items.help_used,
	list_items.solved_on, list_items.time_spent, list_items.notes, list_items.difficulty`

type ListItemRepository interface {
	CollectionRepository
	GetItems(ctx context.Context, userId int64, listId int64) ([]ListItem, error)
	Update(ctx context.Context, userId int64, listId int64, problemId string, patch ItemPatch) (*ListItem, error)
}

type Repository struct {
	db      *sql.DB
	timeout time.Duration
}

func NewRepository(db *sql.DB, timeout time.Duration) *Repository {
	return &Repository{
		db:      db,
		timeout: timeout,
	}
}

// Get list items
func (repository *Repository) GetItems(ctx context.Context, userId int64, listId int64) ([]ListItem, error) {
	return repository.GetListItems(ctx, userId, listId)
}

// Update writes validated practice fields through an ownership-scoped statement.
// Explicit null clears a field; every successful update refreshes updated_at.
func (repository *Repository) Update(ctx context.Context, userId int64, listId int64, problemId string, patch ItemPatch) (*ListItem, error) {
	ctx, cancel := context.WithTimeout(ctx, repository.timeout)
	defer cancel()
	arguments := []any{listId, userId, problemId}
	assignments := []string{"updated_at = CURRENT_TIMESTAMP"}
	// Column names and types come only from this fixed allowlist, never request keys.
	for _, field := range []struct {
		set          bool
		column, kind string
		value        any
	}{
		{patch.Status.Set, "status", "practice_status", patch.Status.Value},
		{patch.HelpUsed.Set, "help_used", "practice_help", patch.HelpUsed.Value},
		{patch.SolvedOn.Set, "solved_on", "timestamptz", patch.SolvedOn.Value},
		{patch.TimeSpent.Set, "time_spent", "integer", patch.TimeSpent.Value},
		{patch.Notes.Set, "notes", "text", patch.Notes.Value},
		{patch.Difficulty.Set, "difficulty", "practice_difficulty", patch.Difficulty.Value},
	} {
		if !field.set {
			continue
		}
		arguments = append(arguments, field.value)
		assignments = append(assignments, fmt.Sprintf("%s = $%d::%s", field.column, len(arguments), field.kind))
	}
	query := `WITH updated AS (UPDATE list_items SET ` + strings.Join(assignments, ", ") + `
		FROM lists WHERE list_items.list_id = lists.id
		AND lists.id = $1 AND lists.user_id = $2 AND list_items.problem_id = $3
		RETURNING list_items.*)
		SELECT list_items.list_id, ` + listItemColumns + `, ratings.rating FROM updated AS list_items
		LEFT JOIN user_problem_ratings AS ratings ON ratings.user_id = $2 AND ratings.problem_id = list_items.problem_id`
	item, _, err := scanListItem(repository.db.QueryRowContext(ctx, query, arguments...))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrItemNotFound
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

// Get all problems in a list
func (repository *Repository) GetListItems(ctx context.Context, userId int64, listId int64) ([]ListItem, error) {
	ctx, cancel := context.WithTimeout(ctx, repository.timeout)
	defer cancel()
	items := []ListItem{}
	query := `
		SELECT lists.id, ` + listItemColumns + `, ratings.rating
		FROM lists
		LEFT JOIN list_items ON list_items.list_id = lists.id
		LEFT JOIN user_problem_ratings AS ratings ON ratings.user_id = lists.user_id AND ratings.problem_id = list_items.problem_id
		WHERE lists.id = $1 AND lists.user_id = $2
		ORDER BY list_items.position, list_items.created_at, list_items.problem_id
	`
	rows, err := repository.db.QueryContext(ctx, query, listId, userId)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	listFound := false
	for rows.Next() {
		item, present, err := scanListItem(rows)
		if err != nil {
			return nil, err
		}
		listFound = true
		if !present {
			continue
		}

		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if !listFound {
		return nil, ErrListNotFound
	}
	return items, nil
}

// scanListItem decodes the shared column projection; false presence denotes an empty LEFT JOIN result.
func scanListItem(scanner interface{ Scan(...any) error }) (ListItem, bool, error) {
	var item ListItem
	var problemId sql.NullString
	var position sql.NullInt64
	var createdAt, updatedAt, solvedOn sql.NullTime
	err := scanner.Scan(&item.ListId, &problemId, &position, &createdAt, &updatedAt,
		&item.Status, &item.HelpUsed, &solvedOn, &item.TimeSpent, &item.Notes, &item.Difficulty, &item.MyRating)
	item.ProblemId = problemId.String
	item.Position = position.Int64
	item.CreatedAt = createdAt.Time
	item.UpdatedAt = updatedAt.Time
	if solvedOn.Valid {
		utc := solvedOn.Time.UTC().Format(time.RFC3339Nano)
		item.SolvedOn = &utc
	}
	return item, problemId.Valid, err
}

func listQueryError(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrListNotFound
	}
	return err
}
