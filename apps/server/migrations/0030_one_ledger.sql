-- One ledger at a time (docs/design.md, What lives in the cloud): a workspace that moved to another Trail
-- stays where it was only as a copy to read, and says where it went. Coming back clears it.
ALTER TABLE workspaces ADD COLUMN moved_to TEXT CHECK (moved_to IS NULL OR length(moved_to) BETWEEN 1 AND 300);
-- The prefixes its keys had before it took an account's (upper case, one space between), so old keys still open.
ALTER TABLE workspaces ADD COLUMN former_prefixes TEXT NOT NULL DEFAULT '';
