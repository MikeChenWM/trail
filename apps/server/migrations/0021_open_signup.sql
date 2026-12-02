-- Anyone can sign up where a server opens it (TRAIL_SIGNUP=open, the cloud edition). Signing-in tables:
-- they come before any workspace.

-- What someone agreed to by signing in, and when: the first time for each version of the terms.
CREATE TABLE terms_accepted (
  account_id   TEXT NOT NULL REFERENCES accounts(id),
  version      TEXT NOT NULL,
  accepted_at  TEXT NOT NULL,
  PRIMARY KEY (account_id, version)
);

-- New accounts per hour, per address (a SHA-256 of it with the hour, not the address as such) and in
-- all ("*"). Rows from earlier hours are thrown away as new sign-ups come.
CREATE TABLE signup_counts (
  hour    TEXT NOT NULL,
  source  TEXT NOT NULL,
  count   INTEGER NOT NULL CHECK (count >= 0),
  PRIMARY KEY (hour, source)
);
