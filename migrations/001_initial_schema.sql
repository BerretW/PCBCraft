CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lowercase CHECK (email = lower(email)),
  CONSTRAINT users_email_length CHECK (char_length(email) BETWEEN 3 AND 254),
  CONSTRAINT users_name_length CHECK (char_length(display_name) BETWEEN 1 AND 120)
);

CREATE TABLE user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  git_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  git_credentials JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE auth_rate_limits (
  key TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts >= 0)
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  eagle_version TEXT NOT NULL DEFAULT '9.6.2',
  grid_unit TEXT NOT NULL DEFAULT 'mm' CHECK (grid_unit IN ('mm', 'inch', 'mil')),
  part_count INTEGER NOT NULL DEFAULT 0 CHECK (part_count >= 0),
  net_count INTEGER NOT NULL DEFAULT 0 CHECK (net_count >= 0),
  has_schematic BOOLEAN NOT NULL DEFAULT true,
  schematic_xml TEXT,
  board_xml TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  git_repo TEXT,
  git_branch TEXT,
  git_path TEXT,
  git_last_commit_sha TEXT,
  last_edited_by_device TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX projects_owner_updated_idx ON projects(owner_id, updated_at DESC);

CREATE TABLE project_shares (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  can_edit BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, email),
  CONSTRAINT project_shares_email_lowercase CHECK (email = lower(email)),
  CONSTRAINT project_shares_email_length CHECK (char_length(email) BETWEEN 3 AND 254)
);

CREATE INDEX project_shares_email_idx ON project_shares(email);

CREATE TABLE libraries (
  id TEXT PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT true,
  source_repo TEXT,
  lbr_xml TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX libraries_owner_updated_idx ON libraries(owner_id, updated_at DESC);
