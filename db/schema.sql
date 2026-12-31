-- OB Analytical Software - NeonDB PostgreSQL schema (Phase 01.15 baseline)
-- Preserves integer-paise monetary fields, Miracle raw source columns,
-- independent invoice/item coverage, follow-up attribution, and import reversal audits.
-- Does NOT store raw workbook bytes or uploaded filenames.

CREATE TABLE IF NOT EXISTS app_users (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  email text UNIQUE,
  role text NOT NULL CHECK (role IN ('owner', 'staff')),
  password_hash text,
  active boolean NOT NULL DEFAULT true,
  theme_preference text CHECK (theme_preference IN ('light', 'dark')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Additive upgrade for existing deployments
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS password_hash text;

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES app_users (id) ON DELETE CASCADE,
  user_agent text NOT NULL DEFAULT '',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS communication_methods (
  code text PRIMARY KEY,
  label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS marketers (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE CHECK (char_length(trim(name)) > 0),
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  normalized_name text NOT NULL,
  city text NOT NULL DEFAULT '',
  mobile_numbers jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(mobile_numbers) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_normalized_name ON customers (normalized_name);

CREATE TABLE IF NOT EXISTS product_categories (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  normalized_name text NOT NULL,
  category_id text NOT NULL REFERENCES product_categories (id) ON DELETE RESTRICT,
  nature text NOT NULL CHECK (nature IN (
    'Recurring Consumable',
    'Usage-Based Consumable',
    'Recurring Service',
    'Replacement-Based',
    'Durable',
    'Requirement-Based',
    'Unclassified'
  )),
  unit text,
  standard_rate_paise bigint CHECK (standard_rate_paise IS NULL OR standard_rate_paise >= 0),
  mrp_paise bigint CHECK (mrp_paise IS NULL OR mrp_paise >= 0),
  rate_updated_at timestamptz,
  rate_updated_by text REFERENCES app_users (id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Additive upgrade for existing deployments
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS standard_rate_paise bigint CHECK (standard_rate_paise IS NULL OR standard_rate_paise >= 0),
  ADD COLUMN IF NOT EXISTS mrp_paise bigint CHECK (mrp_paise IS NULL OR mrp_paise >= 0),
  ADD COLUMN IF NOT EXISTS rate_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS rate_updated_by text REFERENCES app_users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_products_category_id ON products (category_id);
CREATE INDEX IF NOT EXISTS idx_products_normalized_name ON products (normalized_name);

CREATE TABLE IF NOT EXISTS import_runs (
  id text PRIMARY KEY,
  report_type text NOT NULL CHECK (report_type IN ('invoice', 'items', 'mobiles')),
  source_label text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  imported_by text REFERENCES app_users (id) ON DELETE SET NULL,
  added_count integer NOT NULL DEFAULT 0 CHECK (added_count >= 0),
  duplicate_count integer NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
  rejected_count integer NOT NULL DEFAULT 0 CHECK (rejected_count >= 0),
  total_count integer CHECK (total_count IS NULL OR total_count >= 0),
  unmatched_count integer CHECK (unmatched_count IS NULL OR unmatched_count >= 0),
  review_count integer CHECK (review_count IS NULL OR review_count >= 0),
  replacements_count integer CHECK (replacements_count IS NULL OR replacements_count >= 0),
  coverage_through date,
  reported_from date,
  reported_to date,
  latest_transaction date,
  duplicate_refs jsonb,
  workbook_summary jsonb,
  CHECK (reported_from IS NULL OR reported_to IS NULL OR reported_from <= reported_to)
);

CREATE INDEX IF NOT EXISTS idx_import_runs_report_type_imported_at
  ON import_runs (report_type, imported_at DESC);

CREATE TABLE IF NOT EXISTS deleted_import_runs (
  id bigserial PRIMARY KEY,
  import_id text NOT NULL,
  record_snapshot jsonb NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  deleted_by text REFERENCES app_users (id) ON DELETE SET NULL,
  removed_count integer NOT NULL CHECK (removed_count >= 0),
  shared_count integer NOT NULL CHECK (shared_count >= 0),
  dependent_count integer NOT NULL CHECK (dependent_count >= 0),
  backup_label text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_deleted_import_runs_deleted_at
  ON deleted_import_runs (deleted_at DESC);

CREATE TABLE IF NOT EXISTS report_coverage (
  report_type text PRIMARY KEY CHECK (report_type IN ('invoice', 'items')),
  coverage_start date,
  covered_through date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coverage_start IS NULL OR covered_through IS NULL OR coverage_start <= covered_through)
);

CREATE TABLE IF NOT EXISTS invoices (
  bill_no text PRIMARY KEY CHECK (char_length(trim(bill_no)) > 0),
  customer_id text NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
  import_batch_id text REFERENCES import_runs (id) ON DELETE SET NULL,
  po_no text NOT NULL DEFAULT '',
  bill_date date NOT NULL,
  po_date date,
  raw_po_date text,
  cd text NOT NULL DEFAULT '',
  party_name text NOT NULL,
  city_name text NOT NULL DEFAULT '',
  party_gstin_no text NOT NULL DEFAULT '',
  -- Integer paise; NULL taxes preserve blank source cells separately from 0
  gst_assessable_paise bigint NOT NULL,
  state_tax_paise bigint,
  central_tax_paise bigint,
  integrated_tax_paise bigint,
  cess_paise bigint NOT NULL DEFAULT 0,
  bill_amount_paise bigint NOT NULL,
  -- Derived columns matching confirmed invoice rules
  gst_amount_paise bigint GENERATED ALWAYS AS (
    COALESCE(state_tax_paise, 0) + COALESCE(central_tax_paise, 0) + COALESCE(integrated_tax_paise, 0)
  ) STORED,
  gross_amount_paise bigint GENERATED ALWAYS AS (
    CASE
      WHEN COALESCE(state_tax_paise, 0) + COALESCE(central_tax_paise, 0) + COALESCE(integrated_tax_paise, 0) = 0
        THEN bill_amount_paise
      ELSE gst_assessable_paise
    END
  ) STORED,
  net_amount_paise bigint GENERATED ALWAYS AS (bill_amount_paise) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer_bill_date
  ON invoices (customer_id, bill_date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_bill_date
  ON invoices (bill_date);
CREATE INDEX IF NOT EXISTS idx_invoices_import_batch_id
  ON invoices (import_batch_id);

CREATE TABLE IF NOT EXISTS invoice_items (
  id text PRIMARY KEY,
  invoice_bill_no text NOT NULL REFERENCES invoices (bill_no) ON DELETE RESTRICT,
  product_id text NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  import_batch_id text REFERENCES import_runs (id) ON DELETE SET NULL,
  quantity numeric(18, 6) NOT NULL CHECK (quantity > 0),
  rate_paise bigint NOT NULL,
  amount_paise bigint NOT NULL,
  source_bill_no_a text NOT NULL,
  source_bill_no_c text NOT NULL,
  source_ri text NOT NULL DEFAULT '',
  source_row integer NOT NULL CHECK (source_row > 0),
  source_sheet integer,
  source_bill_date date,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice_bill_no
  ON invoice_items (invoice_bill_no);
CREATE INDEX IF NOT EXISTS idx_invoice_items_product_id
  ON invoice_items (product_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_import_batch_id
  ON invoice_items (import_batch_id);

CREATE TABLE IF NOT EXISTS follow_up_events (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
  task_id text,
  submission_id text UNIQUE,
  recorded_by text REFERENCES app_users (id) ON DELETE SET NULL,
  -- Nullable only for legacy imported conversations; enforced on new API writes
  follow_up_by text CHECK (follow_up_by IS NULL OR char_length(trim(follow_up_by)) BETWEEN 1 AND 100),
  communication_method text CHECK (communication_method IS NULL OR communication_method IN (
    'Phone Call', 'WhatsApp', 'Email'
  )),
  communication_methods jsonb,
  contact_date date NOT NULL,
  purchase_date date,
  response text NOT NULL CHECK (response IN (
    'No response', 'Sufficient stock', 'Requirement expected', 'Quotation required',
    'Order expected', 'No requirement', 'Other', 'Quotation sent',
    'Wrong number', 'Awaiting response', 'Complaint'
  )),
  remarks text NOT NULL DEFAULT '' CHECK (char_length(remarks) <= 500),
  next_date date,
  status text NOT NULL CHECK (status IN ('Pending', 'Contacted', 'Scheduled', 'Completed')),
  reason_ids jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(reason_ids) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now()
  -- Note: Scheduled/next_date pairing is enforced on new API writes to keep legacy records importable.
);

CREATE INDEX IF NOT EXISTS idx_follow_up_events_customer_contact_date
  ON follow_up_events (customer_id, contact_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_follow_up_events_task_id
  ON follow_up_events (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_up_events_next_date_scheduled
  ON follow_up_events (next_date) WHERE status = 'Scheduled' AND next_date IS NOT NULL;

CREATE TABLE IF NOT EXISTS workspace_settings (
  id smallint PRIMARY KEY CHECK (id = 1),
  company_name text NOT NULL CHECK (char_length(trim(company_name)) BETWEEN 1 AND 60),
  financial_year integer NOT NULL,
  amount_type text NOT NULL CHECK (amount_type IN ('gross', 'gst', 'net')),
  date_format text NOT NULL CHECK (date_format IN ('DD/MM/YYYY', 'DD MMM YYYY', 'YYYY-MM-DD')),
  theme text NOT NULL CHECK (theme IN ('light', 'dark')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS read_notifications (
  notification_id text PRIMARY KEY,
  read_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS follow_up_tasks (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('Pending', 'Contacted', 'Scheduled', 'Completed')),
  purchase_date date,
  reason_ids jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(reason_ids) = 'array'),
  latest_event_id text REFERENCES follow_up_events (id) ON DELETE SET NULL,
  next_date date,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_customer_id ON follow_up_tasks (customer_id);
CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_status ON follow_up_tasks (status);

CREATE TABLE IF NOT EXISTS sync_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  revision bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE VIEW purchase_history AS
SELECT
  ii.id AS item_id,
  ii.invoice_bill_no AS bill_no,
  i.bill_date,
  i.customer_id,
  c.name AS customer_name,
  ii.product_id,
  p.name AS product_name,
  p.category_id,
  pc.name AS category_name,
  p.nature AS purchasing_nature,
  p.unit,
  ii.quantity,
  ii.rate_paise,
  ii.amount_paise,
  ii.source_bill_no_a,
  ii.source_bill_no_c,
  ii.source_ri,
  ii.source_row,
  ii.source_sheet,
  ii.import_batch_id
FROM invoice_items ii
JOIN invoices i ON i.bill_no = ii.invoice_bill_no
JOIN customers c ON c.id = i.customer_id
JOIN products p ON p.id = ii.product_id
LEFT JOIN product_categories pc ON pc.id = p.category_id;

-- Seed the two independent coverage slots without asserting any coverage date.
INSERT INTO report_coverage (report_type, coverage_start, covered_through)
VALUES ('invoice', NULL, NULL), ('items', NULL, NULL)
ON CONFLICT (report_type) DO NOTHING;

INSERT INTO sync_state (id, revision)
VALUES (1, 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO communication_methods (code, label, sort_order, active)
VALUES
  ('Phone Call', 'Mobile / Phone Call', 1, true),
  ('WhatsApp', 'WhatsApp', 2, true),
  ('Email', 'Email', 3, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO marketers (id, name, is_default, active)
VALUES
  ('sowmiya', 'Sowmiya', true, true),
  ('divya', 'Divya', true, true),
  ('shinaz', 'Shinaz', true, true),
  ('rifya', 'Rifya', true, true)
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- Follow-up Management V2 (additive schema; matches db/migrations/2026-12-follow-up-v2.sql)
-- =============================================================================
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

ALTER TABLE follow_up_tasks
  ADD COLUMN IF NOT EXISTS task_purpose text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_follow_up_tasks_open_purpose
  ON follow_up_tasks (customer_id, task_purpose)
  WHERE task_purpose IS NOT NULL AND status <> 'Completed';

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

-- =============================================================================
-- Intelligent Automated Follow-up Task Management (V3)
-- Matches db/migrations/2026-12-auto-task-mgmt-v3.sql
-- =============================================================================
ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS daily_task_target integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS automation_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS availability_status text NOT NULL DEFAULT 'available',
  ADD COLUMN IF NOT EXISTS allocation_recurring integer,
  ADD COLUMN IF NOT EXISTS allocation_reactivation integer,
  ADD COLUMN IF NOT EXISTS allocation_development integer,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_users_daily_task_target_check') THEN
    ALTER TABLE app_users ADD CONSTRAINT app_users_daily_task_target_check CHECK (daily_task_target BETWEEN 0 AND 500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_users_availability_status_check') THEN
    ALTER TABLE app_users ADD CONSTRAINT app_users_availability_status_check CHECK (availability_status IN ('available', 'unavailable', 'on_leave', 'excluded'));
  END IF;
END $$;

ALTER TABLE customer_follow_up_meta
  ADD COLUMN IF NOT EXISTS owner_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_assigned_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_customer_meta_owner_user_id ON customer_follow_up_meta (owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_meta_assigned_user_id ON customer_follow_up_meta (assigned_user_id) WHERE assigned_user_id IS NOT NULL;

ALTER TABLE follow_up_tasks
  ADD COLUMN IF NOT EXISTS assigned_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_temporary_reassignment boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS due_date date,
  ADD COLUMN IF NOT EXISTS assigned_date date,
  ADD COLUMN IF NOT EXISTS original_due_date date,
  ADD COLUMN IF NOT EXISTS carry_forward_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_carried_forward_date date,
  ADD COLUMN IF NOT EXISTS priority text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS reason_summary text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS next_action text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_by_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'follow_up_tasks_priority_check') THEN
    ALTER TABLE follow_up_tasks ADD CONSTRAINT follow_up_tasks_priority_check CHECK (priority IS NULL OR priority IN ('P1', 'P2', 'P3', 'P4', 'P5'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'follow_up_tasks_source_check') THEN
    ALTER TABLE follow_up_tasks ADD CONSTRAINT follow_up_tasks_source_check CHECK (source IN ('manual', 'auto', 'import'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_assigned_user_status ON follow_up_tasks (assigned_user_id, status);
CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_due_open ON follow_up_tasks (due_date) WHERE status <> 'Completed';
CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_assigned_date ON follow_up_tasks (assigned_date);

ALTER TABLE follow_up_events
  ADD COLUMN IF NOT EXISTS credited_user_id text REFERENCES app_users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_follow_up_events_credited_user ON follow_up_events (credited_user_id, contact_date DESC) WHERE credited_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_up_events_recorded_by ON follow_up_events (recorded_by, contact_date DESC) WHERE recorded_by IS NOT NULL;

ALTER TABLE follow_up_v2_config
  ADD COLUMN IF NOT EXISTS automation_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS execution_time_ist text NOT NULL DEFAULT '09:00',
  ADD COLUMN IF NOT EXISTS holidays jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS auto_assign_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_carry_forward_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ownership_preference_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS workload_balancing_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS import_reassessment_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS last_successful_run_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_failed_run_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_run_date_ist date;

CREATE TABLE IF NOT EXISTS automation_runs (
  id text PRIMARY KEY,
  run_date_ist date NOT NULL,
  trigger_type text NOT NULL CHECK (trigger_type IN ('scheduled', 'manual', 'import_reassessment')),
  initiated_by_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  initiated_by_label text NOT NULL DEFAULT 'system',
  status text NOT NULL CHECK (status IN ('running', 'completed', 'partial', 'skipped', 'failed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  duration_ms integer,
  customers_evaluated integer NOT NULL DEFAULT 0,
  eligible_tasks integer NOT NULL DEFAULT 0,
  new_tasks_generated integer NOT NULL DEFAULT 0,
  tasks_carried_forward integer NOT NULL DEFAULT 0,
  tasks_assigned integer NOT NULL DEFAULT 0,
  tasks_skipped integer NOT NULL DEFAULT 0,
  staff_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  skip_reasons jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text
);

CREATE INDEX IF NOT EXISTS idx_automation_runs_started_at ON automation_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_runs_date_status ON automation_runs (run_date_ist DESC, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_runs_single_running ON automation_runs ((status)) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS user_notifications (
  id text PRIMARY KEY,
  recipient_user_id text NOT NULL REFERENCES app_users (id) ON DELETE CASCADE,
  dedupe_key text UNIQUE,
  kind text NOT NULL CHECK (kind IN (
    'task_assigned', 'task_reassigned', 'callback_due', 'callback_overdue',
    'urgent_requirement', 'quotation_pending', 'complaint_urgent',
    'automation_failed', 'workload_high', 'unassigned_urgent',
    'staff_availability', 'missed_run'
  )),
  title text NOT NULL,
  detail text NOT NULL,
  target_url text NOT NULL DEFAULT '/follow-ups',
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_created ON user_notifications (recipient_user_id, created_at DESC);
