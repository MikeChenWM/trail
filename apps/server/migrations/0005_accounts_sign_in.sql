-- People sign in as accounts. An account is a person across workspaces; in each workspace it has a
-- principal (its membership), which is what records, events and tokens point at. Accounts and
-- pending device codes are the only rows without a workspace: they exist before one is chosen.
CREATE TABLE accounts (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT UNIQUE,
  created_at  TEXT NOT NULL
);
ALTER TABLE principals ADD COLUMN account_id TEXT REFERENCES accounts(id);
ALTER TABLE principals ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member'));
CREATE UNIQUE INDEX principals_account ON principals (workspace_id, account_id) WHERE account_id IS NOT NULL;

-- Every existing person gets an account; the first person in each workspace becomes its admin.
INSERT INTO accounts (id, name, created_at) SELECT id, name, created_at FROM principals WHERE kind = 'human';
UPDATE principals SET account_id = id WHERE kind = 'human';
UPDATE principals SET role = 'admin'
 WHERE kind = 'human'
   AND created_at = (SELECT MIN(q.created_at) FROM principals q WHERE q.workspace_id = principals.workspace_id AND q.kind = 'human');

-- One-time sign-in links, stored as hashes:
--   setup   the first run of a self-hosted server: whoever opens it creates the workspace
--   invite  join a workspace as a new person
--   device  sign an existing person in on another device (the QR code a phone scans)
CREATE TABLE sign_in_links (
  id            TEXT PRIMARY KEY,
  code_hash     TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('setup', 'invite', 'device')),
  workspace_id  TEXT REFERENCES workspaces(id),
  principal_id  TEXT REFERENCES principals(id),
  created_by    TEXT REFERENCES principals(id),
  expires_at    TEXT NOT NULL,
  used_at       TEXT,
  created_at    TEXT NOT NULL,
  CHECK ((kind = 'setup') = (workspace_id IS NULL)),
  CHECK ((kind = 'device') = (principal_id IS NOT NULL))
);

-- Device sign-in for the CLI and the desktop app: the device shows a short code, a person who is
-- already signed in approves it in the browser, and the device then collects its own token.
CREATE TABLE device_codes (
  id                TEXT PRIMARY KEY,
  device_code_hash  TEXT NOT NULL UNIQUE,
  user_code         TEXT NOT NULL UNIQUE,
  client            TEXT NOT NULL,
  principal_id      TEXT REFERENCES principals(id),
  expires_at        TEXT NOT NULL,
  approved_at       TEXT,
  used_at           TEXT,
  created_at        TEXT NOT NULL
);
