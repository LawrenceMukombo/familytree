-- Additive migration: Add optional NRC (National Registration Card) number to people

ALTER TABLE people ADD COLUMN IF NOT EXISTS nrc_number TEXT NOT NULL DEFAULT '';
