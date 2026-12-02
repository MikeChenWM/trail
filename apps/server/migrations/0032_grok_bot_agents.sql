-- A Bot in Grok Bot works on a computer of its own named grok-bot-vm-<n> and says it runs in Grok; it is
-- Grok Bot (core's clientOn), not Grok Build, so agents that signed in from one before are named so.
UPDATE principals SET client = 'grok-bot', version = version + 1 WHERE kind = 'agent' AND client = 'grok' AND host LIKE 'grok-bot-vm-%';
