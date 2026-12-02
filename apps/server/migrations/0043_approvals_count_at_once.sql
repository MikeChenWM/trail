-- An approval a person says to any of their own agents counts when the agent hands it on, wherever that agent runs
-- (M-209). Before, one handed on from a machine of the agent's own waited on the record as a comment (relay
-- "approve", with the record's version it stood at) until the person confirmed it, and the approval that did named
-- it (confirms). Nothing waits any more: such a comment keeps the person's words, marked as handed on from the
-- agent's own machine, as words said, and the rest goes.
UPDATE events SET data = json_set(json_remove(data, '$.relay', '$.version'), '$.alone', json('true'))
 WHERE type = 'comment' AND json_extract(data, '$.relay') IS NOT NULL;
UPDATE events SET data = json_remove(data, '$.confirms')
 WHERE type = 'transition' AND json_extract(data, '$.confirms') IS NOT NULL;
