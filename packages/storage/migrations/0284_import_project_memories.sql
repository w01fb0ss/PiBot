-- pibot:compatible
-- Imported notes can go to a project's memory. Such rows keep scope 'bot' and the writing Bot in
-- owner_id, and name the memory project here, so undo finds them; the previous release ignores
-- the column (its undo then leaves those project notes in place).
ALTER TABLE import_memories ADD COLUMN project_id TEXT;
