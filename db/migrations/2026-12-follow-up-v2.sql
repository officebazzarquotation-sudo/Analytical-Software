-- OB Analytical Software - Follow-up Management V2 (additive, idempotent migration)
-- Preserves all existing customers, invoices, invoice_items, follow_up_events, follow_up_tasks.
-- Does NOT drop or reset any table or row.

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS customer_follow_up_meta (
  customer_id text PRIMARY KEY REFERENCES customers (id) ON DELETE RESTRICT,
  assigned_to text CHECK (assigned_to IS NULL OR char_length(trim(assigned_to)) BETWEEN 1 AND 100),
  assigned_at timestamptz,
  assigned_by text REFERENCES app_users (id) ON DELETE SET NULL,
  priority_override text CHECK (priority_override IS NULL OR priority_override IN ('P1', 'P2', 'P3', 'P4', 'P5')),
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN (
    'unverified', 'verified', 'invalid_contact', 'business_closed', 'do_not_contact'
  )),
  verification_notes text NOT NULL DEFAULT '' CHECK (char_length(verification_notes) <= 500),
  prospect_reason text CHECK (prospect_reason IS NULL OR prospect_reason IN (
    'Product introduction',
    'Identify customer requirements',
    'New business enquiry',
    'Company introduction',
    'Product catalogue sharing',
    'Customer information verification'
  )),
  contact_suspended_until date,
  auto_followup_disabled boolean NOT NULL DEFAULT false,
  updated_by text REFERENCES app_users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_meta_assigned_to
  ON customer_follow_up_meta (assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_meta_verification
  ON customer_follow_up_meta (verification_status);
CREATE INDEX IF NOT EXISTS idx_customer_meta_suspended
  ON customer_follow_up_meta (contact_suspended_until) WHERE contact_suspended_until IS NOT NULL;

CREATE TABLE IF NOT EXISTS follow_up_v2_config (
  id smallint PRIMARY KEY CHECK (id = 1),
  daily_target integer NOT NULL DEFAULT 20 CHECK (daily_target BETWEEN 1 AND 500),
  allocation_recurring integer NOT NULL DEFAULT 10 CHECK (allocation_recurring >= 0),
  allocation_reactivation integer NOT NULL DEFAULT 5 CHECK (allocation_reactivation >= 0),
  allocation_development integer NOT NULL DEFAULT 5 CHECK (allocation_development >= 0),
  repeat_intervals_days jsonb NOT NULL DEFAULT '[30,60,90,180]'::jsonb
    CHECK (jsonb_typeof(repeat_intervals_days) = 'array'),
  default_repeat_interval_days integer NOT NULL DEFAULT 30 CHECK (default_repeat_interval_days BETWEEN 1 AND 365),
  working_days jsonb NOT NULL DEFAULT '[1,2,3,4,5,6]'::jsonb
    CHECK (jsonb_typeof(working_days) = 'array'),
  outcome_rules jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(outcome_rules) = 'object'),
  updated_by text REFERENCES app_users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO follow_up_v2_config (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE follow_up_events
  ADD COLUMN IF NOT EXISTS authenticated_account text,
  ADD COLUMN IF NOT EXISTS outcome text,
  ADD COLUMN IF NOT EXISTS customer_requirements text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS next_time text,
  ADD COLUMN IF NOT EXISTS next_action text,
  ADD COLUMN IF NOT EXISTS priority text,
  ADD COLUMN IF NOT EXISTS previous_status text,
  ADD COLUMN IF NOT EXISTS system_generated boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'follow_up_events_priority_check'
  ) THEN
    ALTER TABLE follow_up_events
      ADD CONSTRAINT follow_up_events_priority_check
      CHECK (priority IS NULL OR priority IN ('P1', 'P2', 'P3', 'P4', 'P5'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_follow_up_events_contact_date
  ON follow_up_events (contact_date DESC);
CREATE INDEX IF NOT EXISTS idx_follow_up_events_outcome
  ON follow_up_events (outcome) WHERE outcome IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_customer_updated
  ON follow_up_tasks (customer_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS follow_up_audit_log (
  id bigserial PRIMARY KEY,
  customer_id text REFERENCES customers (id) ON DELETE RESTRICT,
  action_type text NOT NULL CHECK (action_type IN (
    'follow_up_recorded',
    'assignment_changed',
    'priority_changed',
    'verification_changed',
    'status_changed',
    'auto_generated',
    'auto_resolved',
    'config_changed',
    'import_reassessment',
    'suppression_changed'
  )),
  actor_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  actor_account text NOT NULL DEFAULT '',
  follow_up_by text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_follow_up_audit_customer_created
  ON follow_up_audit_log (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_follow_up_audit_created
  ON follow_up_audit_log (created_at DESC);

-- Prevent duplicate automatic open tasks for the same customer & task purpose
ALTER TABLE follow_up_tasks
  ADD COLUMN IF NOT EXISTS task_purpose text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_follow_up_tasks_open_purpose
  ON follow_up_tasks (customer_id, task_purpose)
  WHERE task_purpose IS NOT NULL AND status <> 'Completed';
