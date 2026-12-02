-- Signing in with an account: Google, or email and password. Any device signs in on its own; one-time
-- links stay for setting up, joining, resetting a password, and the phone's QR shortcut.
PRAGMA defer_foreign_keys = true;

ALTER TABLE accounts ADD COLUMN google_sub TEXT;
ALTER TABLE accounts ADD COLUMN password_hash TEXT;
CREATE UNIQUE INDEX accounts_google ON accounts (google_sub) WHERE google_sub IS NOT NULL;
UPDATE accounts SET email = lower(trim(email)) WHERE email IS NOT NULL;

-- sign_in_links gains "reset": an admin's one-time link that lets a person set a new password.
CREATE TABLE sign_in_links_next (
  id            TEXT PRIMARY KEY,
  code_hash     TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('setup', 'invite', 'device', 'reset')),
  workspace_id  TEXT REFERENCES workspaces(id),
  principal_id  TEXT REFERENCES principals(id),
  created_by    TEXT REFERENCES principals(id),
  expires_at    TEXT NOT NULL,
  used_at       TEXT,
  created_at    TEXT NOT NULL,
  CHECK ((kind = 'setup') = (workspace_id IS NULL)),
  CHECK ((kind IN ('device', 'reset')) = (principal_id IS NOT NULL))
);
INSERT INTO sign_in_links_next SELECT id, code_hash, kind, workspace_id, principal_id, created_by, expires_at, used_at, created_at FROM sign_in_links;
DROP TABLE sign_in_links;
ALTER TABLE sign_in_links_next RENAME TO sign_in_links;

-- A Google sign-in in flight: the state sent to Google (hashed) and the PKCE verifier, for 10
-- minutes. link_id ties it to a setup or invite link when that's what started it.
CREATE TABLE oauth_states (
  id          TEXT PRIMARY KEY,
  state_hash  TEXT NOT NULL UNIQUE,
  verifier    TEXT NOT NULL,
  return_to   TEXT NOT NULL,
  link_id     TEXT REFERENCES sign_in_links(id),
  workspace   TEXT,
  prefix      TEXT,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL
);

-- Wrong passwords per email: after five in a row the email is locked for 15 minutes.
CREATE TABLE login_attempts (
  email         TEXT PRIMARY KEY,
  failures      INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  updated_at    TEXT NOT NULL
);
