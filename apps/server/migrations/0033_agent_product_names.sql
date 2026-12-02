-- An agent Trail named takes its product's name (core CLIENT_LABEL), so two products never meet as "Grok" and
-- "Grok 2": a Bot in Grok Bot was named "Grok", like Grok Build. Only names Trail gave and nobody changed since
-- (no name in the agent's history); a name a person or an agent chose stays, and a name already taken in the
-- workspace is left alone. The agent's history says Trail renamed it.
INSERT INTO agent_events (id, workspace_id, agent_id, actor_id, data, created_at)
WITH products (client, base, product) AS (VALUES ('grok-bot', 'Grok', 'Grok Bot'), ('grok', 'Grok', 'Grok Build')),
named AS (
  SELECT p.id, p.workspace_id, p.name, p.created_at,
         CASE WHEN p.name LIKE x.base || ' on %' THEN x.product || substr(p.name, length(x.base) + 1) ELSE x.product END AS new_name
    FROM principals p JOIN products x ON x.client = p.client
   WHERE p.kind = 'agent'
     AND (p.name = x.base OR p.name GLOB x.base || ' [0-9]*' OR p.name LIKE x.base || ' on %')
     AND NOT EXISTS (SELECT 1 FROM agent_events e WHERE e.agent_id = p.id AND json_extract(e.data, '$.name') IS NOT NULL)
)
SELECT lower(hex(randomblob(16))), n.workspace_id, n.id, n.id, json_object('name', n.new_name, 'from', n.name, 'by', 'trail'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM named n
 WHERE NOT EXISTS (SELECT 1 FROM principals o WHERE o.workspace_id = n.workspace_id AND lower(o.name) = lower(n.new_name))
   AND n.id = (SELECT m.id FROM named m WHERE m.workspace_id = n.workspace_id AND m.new_name = n.new_name ORDER BY m.created_at, m.id LIMIT 1);
UPDATE principals
   SET name = (SELECT json_extract(e.data, '$.name') FROM agent_events e
                WHERE e.agent_id = principals.id AND json_extract(e.data, '$.by') = 'trail' AND json_extract(e.data, '$.from') = principals.name),
       version = version + 1
 WHERE kind = 'agent'
   AND EXISTS (SELECT 1 FROM agent_events e
                WHERE e.agent_id = principals.id AND json_extract(e.data, '$.by') = 'trail' AND json_extract(e.data, '$.from') = principals.name);
