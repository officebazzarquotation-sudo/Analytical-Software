-- OB Analytical Software - Intelligent Automated Follow-up Task Management (V3)
-- Strictly additive, idempotent, non-destructive migration.
-- Does NOT modify passwords, delete accounts, or alter invoices/customers/history.

-- 1. Extend app_users with configurable daily targets, participation & availability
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
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'app_users_daily_task_target_check'
  ) THEN
    ALTER TABLE app_users
      ADD CONSTRAINT app_users_daily_task_target_check
      CHECK (daily_task_target BETWEEN 0 AND 500);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'app_users_availability_status_check'
  ) THEN
    ALTER TABLE app_users
      ADD CONSTRAINT app_users_availability_status_check
      CHECK (availability_status IN ('available', 'unavailable', 'on_leave', 'excluded'));
  END IF;
END $$;

-- Initial seed ONLY when a staff user still has default target = 0 and automation_enabled = false
-- (never overwrites Owner customizations on re-runs, never changes password_hash!).
UPDATE app_users
   SET daily_task_target = 20,
       automation_enabled = true,
       availability_status = 'available',
       allocation_recurring = 10,
       allocation_reactivation = 5,
       allocation_development = 5,
       updated_at = now()
 WHERE role = 'staff'
   AND lower(email) IN ('shanaz', 'divya', 'sowmiya')
   AND daily_task_target = 0
   AND automation_enabled = false;

UPDATE app_users
   SET daily_task_target = 10,
       automation_enabled = true,
       availability_status = 'available',
       allocation_recurring = 5,
       allocation_reactivation = 3,
       allocation_development = 2,
       updated_at = now()
 WHERE role = 'staff'
   AND lower(email) = 'rafiya'
   AND daily_task_target = 0
   AND automation_enabled = false;

-- Ensure legacy shared Staff and Owner remain excluded from automation by default
UPDATE app_users
   SET automation_enabled = false,
       daily_task_target = 0,
       availability_status = 'excluded'
 WHERE (role = 'owner' OR lower(email) = 'staff' OR id = 'staff')
   AND daily_task_target = 0;

-- 2. Extend customer_follow_up_meta with permanent customer ownership (user_id FK)
ALTER TABLE customer_follow_up_meta
  ADD COLUMN IF NOT EXISTS owner_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_user_id text REFERENCES app_users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_assigned_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_customer_meta_owner_user_id
  ON customer_follow_up_meta (owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customer_meta_assigned_user_id
  ON customer_follow_up_meta (assigned_user_id) WHERE assigned_user_id IS NOT NULL;

-- 3. Extend follow_up_tasks with user-ID assignment, ownership, due dates & carry-forward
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
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'follow_up_tasks_priority_check'
  ) THEN
    ALTER TABLE follow_up_tasks
      ADD CONSTRAINT follow_up_tasks_priority_check
      CHECK (priority IS NULL OR priority IN ('P1', 'P2', 'P3', 'P4', 'P5'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'follow_up_tasks_source_check'
  ) THEN
    ALTER TABLE follow_up_tasks
      ADD CONSTRAINT follow_up_tasks_source_check
      CHECK (source IN ('manual', 'auto', 'import'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_assigned_user_status
  ON follow_up_tasks (assigned_user_id, status);
CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_due_open
  ON follow_up_tasks (due_date) WHERE status <> 'Completed';
CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_assigned_date
  ON follow_up_tasks (assigned_date);

-- 4. Track credited staff user ID on follow_up_events (for Owner-on-behalf auditing)
ALTER TABLE follow_up_events
  ADD COLUMN IF NOT EXISTS credited_user_id text REFERENCES app_users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_follow_up_events_credited_user
  ON follow_up_events (credited_user_id, contact_date DESC) WHERE credited_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_up_events_recorded_by
  ON follow_up_events (recorded_by, contact_date DESC) WHERE recorded_by IS NOT NULL;

-- 5. Extend follow_up_v2_config with scheduling, holidays & automation toggles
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

-- 6. Automation execution history table + single-running concurrency lock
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

CREATE INDEX IF NOT EXISTS idx_automation_runs_started_at
  ON automation_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_runs_date_status
  ON automation_runs (run_date_ist DESC, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_runs_single_running
  ON automation_runs ((status))
  WHERE status = 'running';

-- 7. User-specific duplicate-prevented in-app notifications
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

CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient_created
  ON user_notifications (recipient_user_id, created_at DESC);
