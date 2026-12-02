-- Where a sign-in came from, written by the server and never by the client (M-75). An agent's token is
-- "register" only when the agent registered itself with its person's sign-in, on their machine; one from
-- `trail login --agent` (the device flow) is "device", and its person isn't signed in there. Until now
-- this was read from the label, which the client picks.
ALTER TABLE tokens ADD COLUMN origin TEXT NOT NULL DEFAULT 'signin' CHECK (origin IN ('register', 'device', 'signin'));

UPDATE tokens SET origin = 'register'
 WHERE label = 'register' AND principal_id IN (SELECT id FROM principals WHERE kind = 'agent');
UPDATE tokens SET origin = 'device'
 WHERE origin = 'signin' AND principal_id IN (SELECT id FROM principals WHERE kind = 'agent');

-- A pass an agent passed on from a machine of its own now stands while the record is at the version it left
-- it at (events.data.version). Ones still standing under the old rule (no move, result or newer relay since,
-- still at the gate) take the record's version now, so they keep waiting for their person.
UPDATE events SET data = json_set(data, '$.version', (SELECT i.version FROM items i WHERE i.id = events.item_id))
 WHERE type = 'comment' AND json_extract(data, '$.relay') = 'pass' AND json_extract(data, '$.version') IS NULL
   AND EXISTS (SELECT 1 FROM items i JOIN stages s ON s.id = i.stage_id WHERE i.id = events.item_id AND s.type = 'waiting')
   AND NOT EXISTS (SELECT 1 FROM events x WHERE x.item_id = events.item_id AND x.created_at > events.created_at
                     AND (x.type = 'transition' OR json_extract(x.data, '$.result') = 1 OR json_extract(x.data, '$.relay') = 'pass'));
