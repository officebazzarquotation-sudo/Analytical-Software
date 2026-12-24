import { randomUUID } from "node:crypto"
import type { NeonQueryFunction } from "@neondatabase/serverless"
import type {
  AutomationRunRecord,
  AutoTaskRecord,
  AvailabilityStatus,
  FollowUpV2Config,
  PriorityLevel,
  StaffAutomationMember,
  UserNotificationRecord,
} from "../src/domain/types"
import type { SessionUser } from "./auth"
import { mapAutomationRun } from "./automation-engine"

type Sql = NeonQueryFunction<false, false>

export function isLegacySharedStaff(user: Pick<SessionUser, "id" | "email" | "role">): boolean {
  return user.role === "staff" && (user.id === "staff" || user.email.toLowerCase() === "staff")
}

export function isIndividualStaff(user: Pick<SessionUser, "id" | "email" | "role">): boolean {
  return user.role === "staff" && !isLegacySharedStaff(user)
}

async function safeQuery<T = Record<string, unknown>>(sql: Sql, text: string, params?: unknown[]): Promise<T[]> {
  try {
    return (await sql.query(text, params)) as T[]
  } catch (err) {
    const code = (err as { code?: string })?.code
    if (code === "42P01" || code === "42703") return []
    throw err
  }
}

export async function loadV3BootstrapSlice(sql: Sql, user: SessionUser): Promise<{
  staffMembers: StaffAutomationMember[]
  autoTasks: AutoTaskRecord[]
  automationRuns: AutomationRunRecord[]
  userNotifications: UserNotificationRecord[]
  configExtras: Partial<FollowUpV2Config>
}> {
  const isOwner = user.role === "owner"
  const individual = isIndividualStaff(user)

  const [staffRows, taskRows, runRows, notifRows, cfgRows] = await Promise.all([
    isOwner || isLegacySharedStaff(user)
      ? safeQuery(sql, `
          SELECT id, name, email, role, active, daily_task_target, automation_enabled,
                 availability_status, allocation_recurring, allocation_reactivation, allocation_development
            FROM app_users
           WHERE role = 'staff' AND id <> 'staff' AND lower(email) <> 'staff'
           ORDER BY created_at ASC
        `)
      : safeQuery(sql, `
          SELECT id, name, email, role, active, daily_task_target, automation_enabled,
                 availability_status, allocation_recurring, allocation_reactivation, allocation_development
            FROM app_users
           WHERE id = $1
        `, [user.id]),
    individual
      ? safeQuery(sql, `
          SELECT id, customer_id, status, purchase_date::text AS purchase_date, reason_ids,
                 latest_event_id, next_date::text AS next_date, task_purpose,
                 assigned_user_id, owner_user_id, is_temporary_reassignment,
                 due_date::text AS due_date, assigned_date::text AS assigned_date,
                 original_due_date::text AS original_due_date, carry_forward_count,
                 last_carried_forward_date::text AS last_carried_forward_date,
                 priority, category, reason_summary, next_action, source,
                 completed_at::text AS completed_at, completed_by_user_id,
                 updated_at::text AS updated_at
            FROM follow_up_tasks
           WHERE assigned_user_id = $1
           ORDER BY updated_at DESC
        `, [user.id])
      : safeQuery(sql, `
          SELECT id, customer_id, status, purchase_date::text AS purchase_date, reason_ids,
                 latest_event_id, next_date::text AS next_date, task_purpose,
                 assigned_user_id, owner_user_id, is_temporary_reassignment,
                 due_date::text AS due_date, assigned_date::text AS assigned_date,
                 original_due_date::text AS original_due_date, carry_forward_count,
                 last_carried_forward_date::text AS last_carried_forward_date,
                 priority, category, reason_summary, next_action, source,
                 completed_at::text AS completed_at, completed_by_user_id,
                 updated_at::text AS updated_at
            FROM follow_up_tasks
           ORDER BY updated_at DESC
           LIMIT 2500
        `),
    isOwner
      ? safeQuery(sql, `SELECT * FROM automation_runs ORDER BY started_at DESC LIMIT 50`)
      : Promise.resolve([]),
    safeQuery(sql, `
      SELECT id, recipient_user_id, kind, title, detail, target_url,
             read_at::text AS read_at, created_at::text AS created_at
        FROM user_notifications
       WHERE recipient_user_id = $1
       ORDER BY created_at DESC
       LIMIT 40
    `, [user.id]),
    safeQuery(sql, `
      SELECT automation_enabled, execution_time_ist, holidays,
             auto_assign_enabled, auto_carry_forward_enabled,
             ownership_preference_enabled, workload_balancing_enabled,
             import_reassessment_enabled, last_successful_run_at::text AS last_successful_run_at,
             last_failed_run_at::text AS last_failed_run_at,
             last_run_date_ist::text AS last_run_date_ist
        FROM follow_up_v2_config
       WHERE id = 1
    `),
  ])

  const cfg = cfgRows[0]
  return {
    staffMembers: staffRows.map(row => ({
      id: String(row.id),
      name: String(row.name),
      email: String(row.email ?? ""),
      role: row.role === "owner" ? "owner" : "staff",
      active: Boolean(row.active),
      dailyTaskTarget: Number(row.daily_task_target ?? 0),
      automationEnabled: Boolean(row.automation_enabled),
      availabilityStatus: (row.availability_status as AvailabilityStatus) ?? "available",
      allocationRecurring: row.allocation_recurring === null || row.allocation_recurring === undefined ? null : Number(row.allocation_recurring),
      allocationReactivation: row.allocation_reactivation === null || row.allocation_reactivation === undefined ? null : Number(row.allocation_reactivation),
      allocationDevelopment: row.allocation_development === null || row.allocation_development === undefined ? null : Number(row.allocation_development),
    })),
    autoTasks: taskRows.map(row => ({
      id: String(row.id),
      customerId: String(row.customer_id),
      status: row.status as AutoTaskRecord["status"],
      purchaseDate: row.purchase_date ? String(row.purchase_date) : null,
      reasonIds: Array.isArray(row.reason_ids) ? (row.reason_ids as string[]) : [],
      latestEventId: row.latest_event_id ? String(row.latest_event_id) : null,
      nextDate: row.next_date ? String(row.next_date) : null,
      taskPurpose: row.task_purpose ? String(row.task_purpose) : null,
      assignedUserId: row.assigned_user_id ? String(row.assigned_user_id) : null,
      ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null,
      isTemporaryReassignment: Boolean(row.is_temporary_reassignment),
      dueDate: row.due_date ? String(row.due_date) : null,
      assignedDate: row.assigned_date ? String(row.assigned_date) : null,
      originalDueDate: row.original_due_date ? String(row.original_due_date) : null,
      carryForwardCount: Number(row.carry_forward_count ?? 0),
      lastCarriedForwardDate: row.last_carried_forward_date ? String(row.last_carried_forward_date) : null,
      priority: (row.priority as PriorityLevel | null) ?? null,
      category: row.category ? String(row.category) : null,
      reasonSummary: String(row.reason_summary ?? ""),
      nextAction: String(row.next_action ?? ""),
      source: (row.source as AutoTaskRecord["source"]) ?? "manual",
      completedAt: row.completed_at ? String(row.completed_at) : null,
      completedByUserId: row.completed_by_user_id ? String(row.completed_by_user_id) : null,
      updatedAt: row.updated_at ? String(row.updated_at) : null,
    })),
    automationRuns: runRows.map(mapAutomationRun),
    userNotifications: notifRows.map(row => ({
      id: String(row.id),
      recipientUserId: String(row.recipient_user_id),
      kind: String(row.kind),
      title: String(row.title),
      detail: String(row.detail),
      targetUrl: String(row.target_url ?? "/follow-ups"),
      readAt: row.read_at ? String(row.read_at) : null,
      createdAt: String(row.created_at),
    })),
    configExtras: cfg ? {
      automationEnabled: Boolean(cfg.automation_enabled),
      executionTimeIst: cfg.execution_time_ist ? String(cfg.execution_time_ist) : "09:00",
      holidays: Array.isArray(cfg.holidays) ? (cfg.holidays as string[]) : [],
      autoAssignEnabled: Boolean(cfg.auto_assign_enabled),
      autoCarryForwardEnabled: Boolean(cfg.auto_carry_forward_enabled),
      ownershipPreferenceEnabled: Boolean(cfg.ownership_preference_enabled),
      workloadBalancingEnabled: Boolean(cfg.workload_balancing_enabled),
      importReassessmentEnabled: Boolean(cfg.import_reassessment_enabled),
      lastSuccessfulRunAt: cfg.last_successful_run_at ? String(cfg.last_successful_run_at) : null,
      lastFailedRunAt: cfg.last_failed_run_at ? String(cfg.last_failed_run_at) : null,
      lastRunDateIst: cfg.last_run_date_ist ? String(cfg.last_run_date_ist) : null,
    } : {},
  }
}

export async function saveAutomationConfigFieldsDb(
  sql: Sql,
  actor: SessionUser,
  patch: Partial<FollowUpV2Config>,
) {
  const existing = await safeQuery(sql, `
    SELECT automation_enabled, execution_time_ist, holidays,
           auto_assign_enabled, auto_carry_forward_enabled,
           ownership_preference_enabled, workload_balancing_enabled,
           import_reassessment_enabled
      FROM follow_up_v2_config WHERE id = 1
  `)
  const cur = existing[0] ?? {}
  const next = {
    automationEnabled: patch.automationEnabled ?? (cur.automation_enabled === undefined ? true : Boolean(cur.automation_enabled)),
    executionTimeIst: patch.executionTimeIst ?? String(cur.execution_time_ist ?? "09:00"),
    holidays: Array.isArray(patch.holidays)
      ? [...new Set(patch.holidays.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort()
      : (Array.isArray(cur.holidays) ? (cur.holidays as string[]) : []),
    autoAssignEnabled: patch.autoAssignEnabled ?? (cur.auto_assign_enabled === undefined ? true : Boolean(cur.auto_assign_enabled)),
    autoCarryForwardEnabled: patch.autoCarryForwardEnabled ?? (cur.auto_carry_forward_enabled === undefined ? true : Boolean(cur.auto_carry_forward_enabled)),
    ownershipPreferenceEnabled: patch.ownershipPreferenceEnabled ?? (cur.ownership_preference_enabled === undefined ? true : Boolean(cur.ownership_preference_enabled)),
    workloadBalancingEnabled: patch.workloadBalancingEnabled ?? (cur.workload_balancing_enabled === undefined ? true : Boolean(cur.workload_balancing_enabled)),
    importReassessmentEnabled: patch.importReassessmentEnabled ?? (cur.import_reassessment_enabled === undefined ? true : Boolean(cur.import_reassessment_enabled)),
  }
  await sql.query(
    `UPDATE follow_up_v2_config
        SET automation_enabled = $1,
            execution_time_ist = $2,
            holidays = $3::jsonb,
            auto_assign_enabled = $4,
            auto_carry_forward_enabled = $5,
            ownership_preference_enabled = $6,
            workload_balancing_enabled = $7,
            import_reassessment_enabled = $8,
            updated_by = $9,
            updated_at = now()
      WHERE id = 1`,
    [
      next.automationEnabled, next.executionTimeIst, JSON.stringify(next.holidays),
      next.autoAssignEnabled, next.autoCarryForwardEnabled,
      next.ownershipPreferenceEnabled, next.workloadBalancingEnabled,
      next.importReassessmentEnabled, actor.id,
    ],
  )
  await sql.query(
    `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, details)
     VALUES (NULL, 'config_changed', $1, $2, $3::jsonb)`,
    [actor.id, actor.name || actor.email, JSON.stringify({ automationSettingsUpdated: next })],
  )
  await sql.query(`INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now()) ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`)
  return next
}

export async function updateStaffAutomationSettingsDb(
  sql: Sql,
  actor: SessionUser,
  targetUserId: string,
  patch: {
    dailyTaskTarget?: number
    automationEnabled?: boolean
    availabilityStatus?: AvailabilityStatus
    allocationRecurring?: number | null
    allocationReactivation?: number | null
    allocationDevelopment?: number | null
  },
) {
  const rows = await sql.query(
    `SELECT id, name, email, role, active, daily_task_target, automation_enabled,
            availability_status, allocation_recurring, allocation_reactivation, allocation_development
       FROM app_users WHERE id = $1`,
    [targetUserId],
  )
  const cur = rows[0] as Record<string, unknown> | undefined
  if (!cur) throw new Error("Staff account not found.")
  if (cur.role === "owner") throw new Error("Owner account cannot participate in automated staff task assignment.")

  const target = patch.dailyTaskTarget !== undefined ? Math.max(0, Math.min(500, Math.trunc(patch.dailyTaskTarget))) : Number(cur.daily_task_target ?? 0)
  const enabled = patch.automationEnabled !== undefined ? patch.automationEnabled : Boolean(cur.automation_enabled)
  const avail = patch.availabilityStatus ?? (cur.availability_status as AvailabilityStatus) ?? "available"
  const rec = patch.allocationRecurring !== undefined ? patch.allocationRecurring : (cur.allocation_recurring as number | null)
  const reac = patch.allocationReactivation !== undefined ? patch.allocationReactivation : (cur.allocation_reactivation as number | null)
  const dev = patch.allocationDevelopment !== undefined ? patch.allocationDevelopment : (cur.allocation_development as number | null)

  await sql.query(
    `UPDATE app_users
        SET daily_task_target = $2,
            automation_enabled = $3,
            availability_status = $4,
            allocation_recurring = $5,
            allocation_reactivation = $6,
            allocation_development = $7,
            updated_at = now()
      WHERE id = $1`,
    [targetUserId, target, enabled, avail, rec, reac, dev],
  )
  await sql.query(
    `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
     VALUES (NULL, 'config_changed', $1, $2, $3, $4::jsonb)`,
    [actor.id, actor.name || actor.email, String(cur.name), JSON.stringify({ targetUserId, target, enabled, availabilityStatus: avail })],
  )
  await sql.query(`INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now()) ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`)
  const updated = await sql.query(`SELECT id, name, email, role, active, daily_task_target, automation_enabled, availability_status, allocation_recurring, allocation_reactivation, allocation_development FROM app_users WHERE id = $1`, [targetUserId])
  const u = updated[0] as Record<string, unknown>
  return {
    id: String(u.id),
    name: String(u.name),
    email: String(u.email ?? ""),
    role: "staff" as const,
    active: Boolean(u.active),
    dailyTaskTarget: Number(u.daily_task_target ?? 0),
    automationEnabled: Boolean(u.automation_enabled),
    availabilityStatus: (u.availability_status as AvailabilityStatus) ?? "available",
    allocationRecurring: u.allocation_recurring === null || u.allocation_recurring === undefined ? null : Number(u.allocation_recurring),
    allocationReactivation: u.allocation_reactivation === null || u.allocation_reactivation === undefined ? null : Number(u.allocation_reactivation),
    allocationDevelopment: u.allocation_development === null || u.allocation_development === undefined ? null : Number(u.allocation_development),
  }
}

export async function transferCustomerOwnershipDb(
  sql: Sql,
  actor: SessionUser,
  customerIds: string[],
  newOwnerUserId: string | null,
) {
  const cleanIds = [...new Set(customerIds.filter(Boolean))].slice(0, 500)
  if (!cleanIds.length) throw new Error("Select at least one customer.")
  let newOwnerName: string | null = null
  if (newOwnerUserId) {
    const uRows = await sql.query(`SELECT id, name, role, active FROM app_users WHERE id = $1`, [newOwnerUserId])
    const u = uRows[0] as { id: string; name: string; role: string; active: boolean } | undefined
    if (!u || !u.active) throw new Error("Selected staff account was not found or is inactive.")
    newOwnerName = u.name
  }

  const nowIso = new Date().toISOString()
  for (const cid of cleanIds) {
    await sql.query(
      `INSERT INTO customer_follow_up_meta (
         customer_id, owner_user_id, owner_assigned_at, assigned_user_id, assigned_to, assigned_at, assigned_by, updated_by, updated_at
       ) VALUES ($1, $2, $3, $2, $4, $3, $5, $5, now())
       ON CONFLICT (customer_id) DO UPDATE SET
         owner_user_id = EXCLUDED.owner_user_id,
         owner_assigned_at = EXCLUDED.owner_assigned_at,
         assigned_user_id = EXCLUDED.assigned_user_id,
         assigned_to = EXCLUDED.assigned_to,
         assigned_at = EXCLUDED.assigned_at,
         assigned_by = EXCLUDED.assigned_by,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [cid, newOwnerUserId, newOwnerUserId ? nowIso : null, newOwnerName, actor.id],
    )
    await sql.query(
      `UPDATE follow_up_tasks
          SET owner_user_id = $2,
              assigned_user_id = $2,
              is_temporary_reassignment = false,
              updated_at = now()
        WHERE customer_id = $1 AND status <> 'Completed'`,
      [cid, newOwnerUserId],
    )
    await sql.query(
      `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
       VALUES ($1, 'assignment_changed', $2, $3, $4, $5::jsonb)`,
      [cid, actor.id, actor.name || actor.email, newOwnerName, JSON.stringify({ transferOwnershipTo: newOwnerUserId, name: newOwnerName })],
    )
  }

  if (newOwnerUserId && cleanIds.length > 0) {
    await sql.query(
      `INSERT INTO user_notifications (id, recipient_user_id, dedupe_key, kind, title, detail, target_url)
       VALUES ($1, $2, $3, 'task_reassigned', $4, $5, '/follow-ups')
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        "notif-" + randomUUID(),
        newOwnerUserId,
        `ownership:${newOwnerUserId}:${nowIso.slice(0, 16)}:${cleanIds.length}`,
        `${cleanIds.length} customer(s) transferred to you`,
        `Permanent ownership updated by ${actor.name || "Owner"}.`,
      ],
    )
  }
  await sql.query(`INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now()) ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`)
  return { count: cleanIds.length, ownerUserId: newOwnerUserId, ownerName: newOwnerName }
}

export async function reassignTaskDb(
  sql: Sql,
  actor: SessionUser,
  taskId: string,
  targetUserId: string,
  temporary: boolean,
) {
  const [taskRows, userRows] = await Promise.all([
    sql.query(`SELECT id, customer_id, owner_user_id, assigned_user_id FROM follow_up_tasks WHERE id = $1`, [taskId]),
    sql.query(`SELECT id, name, active FROM app_users WHERE id = $1`, [targetUserId]),
  ])
  const task = taskRows[0] as { id: string; customer_id: string; owner_user_id: string | null; assigned_user_id: string | null } | undefined
  const target = userRows[0] as { id: string; name: string; active: boolean } | undefined
  if (!task) throw new Error("Task not found.")
  if (!target || !target.active) throw new Error("Target staff account not found or inactive.")

  await sql.query(
    `UPDATE follow_up_tasks
        SET assigned_user_id = $2,
            owner_user_id = CASE WHEN $3 THEN owner_user_id ELSE $2 END,
            is_temporary_reassignment = $3,
            updated_at = now()
      WHERE id = $1`,
    [taskId, targetUserId, temporary],
  )
  await sql.query(
    `UPDATE customer_follow_up_meta
        SET assigned_user_id = $2,
            assigned_to = $3,
            owner_user_id = CASE WHEN $4 THEN owner_user_id ELSE $2 END,
            updated_at = now()
      WHERE customer_id = $1`,
    [task.customer_id, targetUserId, target.name, temporary],
  )
  await sql.query(
    `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
     VALUES ($1, 'assignment_changed', $2, $3, $4, $5::jsonb)`,
    [task.customer_id, actor.id, actor.name || actor.email, target.name, JSON.stringify({ taskId, targetUserId, temporary })],
  )
  await sql.query(
    `INSERT INTO user_notifications (id, recipient_user_id, dedupe_key, kind, title, detail, target_url)
     VALUES ($1, $2, $3, 'task_reassigned', $4, $5, $6)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [
      "notif-" + randomUUID(),
      targetUserId,
      `reassign:${taskId}:${targetUserId}:${Date.now()}`,
      temporary ? "Temporary task assigned" : "Task reassigned to you",
      `Assigned by ${actor.name || "Owner"}.`,
      `/follow-ups?customer=${encodeURIComponent(task.customer_id)}`,
    ],
  )
  await sql.query(`INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now()) ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`)
  return { taskId, targetUserId, targetName: target.name, temporary }
}

export async function markUserNotificationsReadDb(sql: Sql, userId: string, ids: string[]) {
  if (ids.length) {
    await sql.query(
      `UPDATE user_notifications SET read_at = now() WHERE recipient_user_id = $1 AND id = ANY($2::text[]) AND read_at IS NULL`,
      [userId, ids],
    )
  } else {
    await sql.query(
      `UPDATE user_notifications SET read_at = now() WHERE recipient_user_id = $1 AND read_at IS NULL`,
      [userId],
    )
  }
  await sql.query(`INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now()) ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`)
}
