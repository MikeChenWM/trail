-- Agents take their client's short name, the way T3 Code shows them: "Claude" rather than
-- "Claude Code", "Gemini" rather than "Gemini CLI", "Copilot" rather than "GitHub Copilot". Only
-- names still at the old default change; a name a person chose stays, and a name already taken in the
-- workspace is left alone.
UPDATE principals SET name = 'Claude', version = version + 1
 WHERE kind = 'agent' AND client = 'claude-code' AND name = 'Claude Code'
   AND NOT EXISTS (SELECT 1 FROM principals o WHERE o.workspace_id = principals.workspace_id AND lower(o.name) = 'claude');
UPDATE principals SET name = 'Gemini', version = version + 1
 WHERE kind = 'agent' AND client = 'gemini' AND name = 'Gemini CLI'
   AND NOT EXISTS (SELECT 1 FROM principals o WHERE o.workspace_id = principals.workspace_id AND lower(o.name) = 'gemini');
UPDATE principals SET name = 'Copilot', version = version + 1
 WHERE kind = 'agent' AND client = 'copilot' AND name = 'GitHub Copilot'
   AND NOT EXISTS (SELECT 1 FROM principals o WHERE o.workspace_id = principals.workspace_id AND lower(o.name) = 'copilot');
