-- How a project is marked: an icon from the library (PROJECT_ICONS in core; null is its first letter) and
-- a color (null picks one from its slug). Agents choose; people tell their agents.
ALTER TABLE projects ADD COLUMN icon TEXT CHECK (icon IS NULL OR length(icon) BETWEEN 1 AND 30);
ALTER TABLE projects ADD COLUMN color TEXT CHECK (color IS NULL OR length(color) BETWEEN 1 AND 20);

-- The address of a person's picture, from their latest sign-in with Google.
ALTER TABLE accounts ADD COLUMN avatar_url TEXT CHECK (avatar_url IS NULL OR length(avatar_url) BETWEEN 1 AND 1000);
