-- The language a person works in, a tag Trail lists (zh-CN, en): what their agents talk to them in and
-- write for them (M-90). Empty until they say, and then they're asked once.
ALTER TABLE principals ADD COLUMN language TEXT CHECK (language IS NULL OR length(language) BETWEEN 2 AND 20);
