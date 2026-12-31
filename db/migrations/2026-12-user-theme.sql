-- Per-user theme preference (Dark / Light) independent of global workspace settings.
ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS theme_preference text
  CHECK (theme_preference IN ('light', 'dark'));
