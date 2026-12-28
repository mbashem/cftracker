INSERT INTO migration_meta.table_migrations (table_name, rollback_version)
VALUES ('auth_refresh_token_families', 9), ('auth_refresh_tokens', 9)
ON CONFLICT (table_name) DO UPDATE
SET rollback_version = EXCLUDED.rollback_version;

CREATE TABLE auth_refresh_token_families (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL,
    last_used_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
);

CREATE INDEX auth_refresh_token_families_user_id_idx ON auth_refresh_token_families (user_id);
CREATE INDEX auth_refresh_token_families_expires_at_idx ON auth_refresh_token_families (expires_at);

CREATE TABLE auth_refresh_tokens (
    token_hash BYTEA PRIMARY KEY CHECK (octet_length(token_hash) = 32),
    family_id UUID NOT NULL REFERENCES auth_refresh_token_families(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
);

CREATE INDEX auth_refresh_tokens_family_id_idx ON auth_refresh_tokens (family_id);
CREATE UNIQUE INDEX auth_refresh_tokens_active_family_idx
    ON auth_refresh_tokens (family_id) WHERE used_at IS NULL;
