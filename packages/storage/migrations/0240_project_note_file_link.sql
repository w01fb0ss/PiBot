-- pibot:compatible
-- Marks project notes that live in the project's AGENTS.md section, so deleting a line from the
-- file retires the note instead of leaving it in prompts. NULL (unknown) for existing rows; read-back
-- marks a note once it sees it in the file. Older builds ignore the column.
ALTER TABLE scoped_memories ADD COLUMN in_project_file INTEGER DEFAULT NULL
  CHECK(in_project_file IS NULL OR in_project_file IN (0,1));
