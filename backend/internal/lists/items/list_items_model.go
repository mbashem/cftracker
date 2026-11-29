package items

import (
	"encoding/json"
	"time"
	"unicode/utf8"
)

type ListItem struct {
	Practice
	ListId    int64     `json:"list_id"`
	ProblemId string    `json:"problem_id"`
	Position  int64     `json:"position"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	MyRating  *int64    `json:"my_rating"`
}

// Field distinguishes an omitted JSON property from an explicit null.
type Field[T any] struct {
	Set   bool
	Value *T
}

// UnmarshalJSON records property presence independently of null so PATCH can distinguish clearing from omission.
func (field *Field[T]) UnmarshalJSON(data []byte) error {
	if !utf8.Valid(data) {
		return ErrInvalidPractice
	}
	field.Set = true
	return json.Unmarshal(data, &field.Value)
}

// suppliedValue ignores unset programmatic values, matching omitted JSON properties.
func (field Field[T]) suppliedValue() *T {
	if !field.Set {
		return nil
	}
	return field.Value
}

// ItemPatch is the partial-update contract for an item. New editable fields can
// extend this type and the existing PATCH endpoint.
type ItemPatch struct {
	Status     Field[PracticeStatus]     `json:"status"`
	HelpUsed   Field[PracticeHelp]       `json:"help_used"`
	SolvedOn   Field[string]             `json:"solved_on"`
	TimeSpent  Field[int64]              `json:"time_spent"`
	Notes      Field[string]             `json:"notes"`
	Difficulty Field[PracticeDifficulty] `json:"difficulty"`
}

// Empty reports whether the request supplies any editable property, including an explicit null.
func (patch ItemPatch) Empty() bool {
	return !patch.Status.Set && !patch.HelpUsed.Set && !patch.SolvedOn.Set && !patch.TimeSpent.Set && !patch.Notes.Set && !patch.Difficulty.Set
}

// Values extracts supplied values for validation; the patch retains presence bits needed for writes.
func (patch ItemPatch) Values() Practice {
	return Practice{
		Status: patch.Status.suppliedValue(), HelpUsed: patch.HelpUsed.suppliedValue(), SolvedOn: patch.SolvedOn.suppliedValue(),
		TimeSpent: patch.TimeSpent.suppliedValue(), Notes: patch.Notes.suppliedValue(), Difficulty: patch.Difficulty.suppliedValue(),
	}
}

// Normalize validates supplied fields and copies normalized values back without changing presence bits.
func (patch *ItemPatch) Normalize() error {
	values := patch.Values()
	if err := values.Normalize(); err != nil {
		return err
	}
	patch.Status.Value = values.Status
	patch.HelpUsed.Value = values.HelpUsed
	patch.SolvedOn.Value = values.SolvedOn
	patch.TimeSpent.Value = values.TimeSpent
	patch.Notes.Value = values.Notes
	patch.Difficulty.Value = values.Difficulty
	return nil
}
