CREATE TYPE practice_status AS ENUM ('not_started', 'attempted', 'in_progress', 'solved');
CREATE TYPE practice_help AS ENUM ('none', 'test_case', 'hint', 'editorial', 'solution');
CREATE TYPE practice_difficulty AS ENUM ('easy', 'medium', 'difficult');

ALTER TABLE list_items
    ADD COLUMN status practice_status,
    ADD COLUMN help_used practice_help,
    ADD COLUMN solved_on TIMESTAMPTZ(3),
    ADD COLUMN time_spent INTEGER,
    ADD COLUMN notes TEXT,
    ADD COLUMN difficulty practice_difficulty,
    ADD CONSTRAINT list_items_solved_on_range CHECK (
        solved_on >= TIMESTAMPTZ '0001-01-01 00:00:00+00'
        AND solved_on < TIMESTAMPTZ '10000-01-01 00:00:00+00'
    ),
    ADD CONSTRAINT list_items_time_nonnegative CHECK (time_spent >= 0),
    ADD CONSTRAINT list_items_notes_length CHECK (char_length(notes) <= 512);

COMMENT ON COLUMN list_items.time_spent IS 'Active practice time in seconds.';
