-- The template for what goes out to others (campaigns, posts, emails) is called what it is: publishing, where
-- it was operations, a name that also meant a job that starts on the everyday template. A clean break, with
-- nothing kept of the old name: the projects on it and a person's decisions that name it say publishing now.
UPDATE projects SET template = 'publishing' WHERE template = 'operations';

UPDATE person_events SET data = json_set(data, '$.value.template', 'publishing')
 WHERE type = 'project_added' AND json_extract(data, '$.value.template') = 'operations';
UPDATE person_events SET data = json_set(data, '$.value', 'publishing')
 WHERE type = 'template_changed' AND json_extract(data, '$.value') = 'operations';
