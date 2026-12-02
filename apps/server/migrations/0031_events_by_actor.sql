-- When each agent last did something on a record, read with its list: an agent shows once it has signed in or
-- acted (hasShownUp in core), and one whose sign-ins are gone (its workspace moved) still says when it last worked.
CREATE INDEX events_by_actor ON events (actor_id, created_at);
