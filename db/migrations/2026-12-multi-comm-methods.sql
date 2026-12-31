-- Allow selecting multiple communication methods (Phone Call, WhatsApp, Email) per follow-up event.
-- Existing communication_method remains populated with the primary (first selected) method for backward compatibility.
ALTER TABLE follow_up_events
  ADD COLUMN IF NOT EXISTS communication_methods jsonb;
