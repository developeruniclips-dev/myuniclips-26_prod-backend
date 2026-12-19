-- Additive private course revision storage. Existing published rows are unchanged.
ALTER TABLE course_workflows ADD COLUMN edit_draft JSON NULL;
-- Retain removed lesson IDs for existing progress/history references.
ALTER TABLE videos ADD COLUMN retired_at DATETIME NULL;
