-- OB Analytical Software - Product Rates (additive migration)
-- Adds optional Owner-editable Standard Rate and MRP columns (integer paise) to products.
-- Strictly non-destructive: preserves all existing products, invoices, and itemwise records.

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS standard_rate_paise bigint CHECK (standard_rate_paise IS NULL OR standard_rate_paise >= 0),
  ADD COLUMN IF NOT EXISTS mrp_paise bigint CHECK (mrp_paise IS NULL OR mrp_paise >= 0),
  ADD COLUMN IF NOT EXISTS rate_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS rate_updated_by text REFERENCES app_users (id) ON DELETE SET NULL;
