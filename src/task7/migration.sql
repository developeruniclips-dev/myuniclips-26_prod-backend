-- Proposed additive Task 7 migration only. No startup DDL, no historical inference/backfill.
ALTER TABLE users ADD COLUMN avatar_selected_at DATETIME(3) NULL;
ALTER TABLE ng_bank_destinations ADD COLUMN account_number_masked CHAR(10) NULL;
