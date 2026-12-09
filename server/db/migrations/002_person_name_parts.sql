-- Additive migration v1.1: split person names into first (given), middle, other, and surname (family)
ALTER TABLE people ADD COLUMN IF NOT EXISTS middle_name TEXT NOT NULL DEFAULT '';
ALTER TABLE people ADD COLUMN IF NOT EXISTS other_names TEXT NOT NULL DEFAULT '';
