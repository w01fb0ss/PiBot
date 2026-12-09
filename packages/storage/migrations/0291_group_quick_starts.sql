-- pibot:compatible
-- Persisted starter suggestions for empty group topics (JSON array of strings; NULL = not stored
-- yet) and their provenance ('template' | 'generated'). Older builds ignore both nullable columns.
ALTER TABLE groups ADD COLUMN quick_starts TEXT;
ALTER TABLE groups ADD COLUMN quick_starts_source TEXT CHECK(quick_starts_source IS NULL OR quick_starts_source IN ('template','generated'));

-- Backfill existing built-in template groups from their latest program-generated welcome/update
-- quickStarts metadata so every empty topic shows them without a redundant model call.
UPDATE groups
SET quick_starts = (
  SELECT json_extract(m.usage, '$.groupQuickStarts')
  FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE c.group_id = groups.id
    AND c.kind = 'group'
    AND m.role = 'assistant'
    AND m.run_id IS NULL
    AND m.status = 'done'
    AND json_type(m.usage, '$.groupQuickStarts') = 'array'
    AND json_array_length(m.usage, '$.groupQuickStarts') BETWEEN 1 AND 6
  ORDER BY m.created_at DESC, m.rowid DESC
  LIMIT 1
),
quick_starts_source = 'template'
WHERE quick_starts IS NULL
  AND EXISTS (
    SELECT 1
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.group_id = groups.id
      AND c.kind = 'group'
      AND m.role = 'assistant'
      AND m.run_id IS NULL
      AND m.status = 'done'
      AND json_type(m.usage, '$.groupQuickStarts') = 'array'
      AND json_array_length(m.usage, '$.groupQuickStarts') BETWEEN 1 AND 6
  );
