-- Additive migration v1.2: explicit birth_order for arranging children in order of birth
ALTER TABLE people ADD COLUMN IF NOT EXISTS birth_order INTEGER;
