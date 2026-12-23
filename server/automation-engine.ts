import { randomUUID } from "node:crypto"
import type { NeonQueryFunction } from "@neondatabase/serverless"
import { businessToday, daysBetween, financialYear } from "../src/domain/dates"
import {
  planDailyAutomationRun,
  type AutomationBucket,
  type AutomationPlanResult,
  type EligibleCandidate,
} from "../src/domain/follow-ups/automation"
import {
  DEFAULT_V2_CONFIG,
  mapLegacyResponseToOutcome,
  normalizeV2Config,
} from "../src/domain/follow-ups/v2"
import type {
  AutomationRunRecord,
  AutoTaskRecord,
  AvailabilityStatus,
  CustomerFollowUpMeta,
  FollowUpOutcome,
  FollowUpV2Config,
  PriorityLevel,
  StaffAutomationMember,
} from "../src/domain/types"

type Sql = NeonQueryFunction<false, false>

function mapStaffMember(row: Record<string, unknown>): StaffAutomationMember {
  return {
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
  }
}

function mapAutoTask(row: Record<string, unknown>): AutoTaskRecord {
  return {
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
  }
}

export function mapAutomationRun(row: Record<string, unknown>): AutomationRunRecord {
  return {
    id: String(row.id),
    runDateIst: String(row.run_date_ist),
    triggerType: row.trigger_type as AutomationRunRecord["triggerType"],
    initiatedByUserId: row.initiated_by_user_id ? String(row.initiated_by_user_id) : null,
    initiatedByLabel: String(row.initiated_by_label ?? "system"),
    status: row.status as AutomationRunRecord["status"],
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : Number(row.duration_ms),
    customersEvaluated: Number(row.customers_evaluated ?? 0),
    eligibleTasks: Number(row.eligible_tasks ?? 0),
    newTasksGenerated: Number(row.new_tasks_generated ?? 0),
    tasksCarriedForward: Number(row.tasks_carried_forward ?? 0),
    tasksAssigned: Number(row.tasks_assigned ?? 0),
    tasksSkipped: Number(row.tasks_skipped ?? 0),
    staffBreakdown: (row.staff_breakdown as AutomationRunRecord["staffBreakdown"]) ?? {},
    skipReasons: (row.skip_reasons as Record<string, number>) ?? {},
    errorMessage: row.error_message ? String(row.error_message) : null,
  }
}

async function loadAutomationConfig(sql: Sql): Promise<FollowUpV2Config> {
  const rows = await sql.query(`SELECT * FROM follow_up_v2_config WHERE id = 1`)
  const row = rows[0] as Record<string, unknown> | undefined
  if (!row) return DEFAULT_V2_CONFIG
  const base = normalizeV2Config({
    dailyTarget: Number(row.daily_target ?? 20),
    allocationRecurring: Number(row.allocation_recurring ?? 10),
    allocationReactivation: Number(row.allocation_reactivation ?? 5),
    allocationDevelopment: Number(row.allocation_development ?? 5),
    repeatIntervalsDays: row.repeat_intervals_days as number[],
    defaultRepeatIntervalDays: Number(row.default_repeat_interval_days ?? 30),
    workingDays: row.working_days as number[],
    outcomeRules: row.outcome_rules as FollowUpV2Config["outcomeRules"],
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  })
  return {
    ...base,
    automationEnabled: row.automation_enabled === undefined ? true : Boolean(row.automation_enabled),
    executionTimeIst: row.execution_time_ist ? String(row.execution_time_ist) : "09:00",
    holidays: Array.isArray(row.holidays) ? (row.holidays as string[]) : [],
    autoAssignEnabled: row.auto_assign_enabled === undefined ? true : Boolean(row.auto_assign_enabled),
    autoCarryForwardEnabled: row.auto_carry_forward_enabled === undefined ? true : Boolean(row.auto_carry_forward_enabled),
    ownershipPreferenceEnabled: row.ownership_preference_enabled === undefined ? true : Boolean(row.ownership_preference_enabled),
    workloadBalancingEnabled: row.workload_balancing_enabled === undefined ? true : Boolean(row.workload_balancing_enabled),
    importReassessmentEnabled: row.import_reassessment_enabled === undefined ? true : Boolean(row.import_reassessment_enabled),
    lastSuccessfulRunAt: row.last_successful_run_at ? String(row.last_successful_run_at) : null,
    lastFailedRunAt: row.last_failed_run_at ? String(row.last_failed_run_at) : null,
    lastRunDateIst: row.last_run_date_ist ? String(row.last_run_date_ist) : null,
  }
}

async function createNotification(
  sql: Sql,
  params: {
    recipientUserId: string
    dedupeKey: string
    kind: string
    title: string
    detail: string
    targetUrl?: string
  },
) {
  await sql.query(
    `INSERT INTO user_notifications (id, recipient_user_id, dedupe_key, kind, title, detail, target_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [
      "notif-" + randomUUID(),
      params.recipientUserId,
      params.dedupeKey,
      params.kind,
      params.title,
      params.detail,
      params.targetUrl ?? "/follow-ups",
    ],
  )
}

function addDaysIso(iso: string, days: number): string {
  return new Date(Date.parse(iso + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10)
}

async function buildEligibleCandidates(
  sql: Sql,
  config: FollowUpV2Config,
  today: string,
): Promise<{
  customersEvaluated: number
  metaMap: Record<string, CustomerFollowUpMeta>
  candidates: EligibleCandidate[]
  skipReasons: Record<string, number>
}> {
  const [covRows, custInvRows, metaRows, latestEventRows] = await Promise.all([
    sql.query(`SELECT coverage_start::text AS start, covered_through::text AS through FROM report_coverage WHERE report_type = 'invoice'`),
    sql.query(`
      SELECT c.id, c.name, c.mobile_numbers,
             COALESCE(array_agg(DISTINCT i.bill_date::text ORDER BY i.bill_date::text) FILTER (WHERE i.bill_date IS NOT NULL), ARRAY[]::text[]) AS bill_dates,
             COALESCE(sum(i.bill_amount_paise), 0)::text AS net_paise
        FROM customers c
        LEFT JOIN invoices i ON i.customer_id = c.id AND i.bill_date <= $1::date
       GROUP BY c.id, c.name, c.mobile_numbers
    `, [today]),
    sql.query(`
      SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
             owner_user_id, assigned_user_id, owner_assigned_at::text AS owner_assigned_at,
             priority_override, verification_status, verification_notes, prospect_reason,
             contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
             updated_at::text AS updated_at
        FROM customer_follow_up_meta
    `),
    sql.query(`
      SELECT DISTINCT ON (customer_id)
             customer_id, response, outcome, status, next_date::text AS next_date,
             contact_date::text AS contact_date, purchase_date::text AS purchase_date
        FROM follow_up_events
       ORDER BY customer_id, created_at DESC, id DESC
    `),
  ])

  const coveredThrough = covRows[0]?.through ? String(covRows[0].through) : today
  const asOf = coveredThrough < today ? coveredThrough : today
  const currentFy = financialYear(asOf)

  const metaMap: Record<string, CustomerFollowUpMeta> = {}
  for (const r of metaRows as Record<string, unknown>[]) {
    const cid = String(r.customer_id)
    metaMap[cid] = {
      customerId: cid,
      assignedTo: r.assigned_to ? String(r.assigned_to) : null,
      assignedAt: r.assigned_at ? String(r.assigned_at) : null,
      assignedBy: r.assigned_by ? String(r.assigned_by) : null,
      ownerUserId: r.owner_user_id ? String(r.owner_user_id) : null,
      assignedUserId: r.assigned_user_id ? String(r.assigned_user_id) : null,
      ownerAssignedAt: r.owner_assigned_at ? String(r.owner_assigned_at) : null,
      priorityOverride: (r.priority_override as PriorityLevel | null) ?? null,
      verificationStatus: (r.verification_status as CustomerFollowUpMeta["verificationStatus"]) ?? "unverified",
      verificationNotes: String(r.verification_notes ?? ""),
      prospectReason: (r.prospect_reason as CustomerFollowUpMeta["prospectReason"]) ?? null,
      contactSuspendedUntil: r.contact_suspended_until ? String(r.contact_suspended_until) : null,
      autoFollowupDisabled: Boolean(r.auto_followup_disabled),
      updatedAt: r.updated_at ? String(r.updated_at) : null,
    }
  }

  const latestEventByCust = new Map<string, {
    response: string
    outcome: FollowUpOutcome
    status: string
    nextDate: string | null
    contactDate: string
    purchaseDate: string | null
  }>()
  for (const ev of latestEventRows as Record<string, unknown>[]) {
    const rawResp = String(ev.response)
    const outcome = (ev.outcome as FollowUpOutcome | null) ?? mapLegacyResponseToOutcome(rawResp as Parameters<typeof mapLegacyResponseToOutcome>[0])
    latestEventByCust.set(String(ev.customer_id), {
      response: rawResp,
      outcome,
      status: String(ev.status),
      nextDate: ev.next_date ? String(ev.next_date) : null,
      contactDate: String(ev.contact_date),
      purchaseDate: ev.purchase_date ? String(ev.purchase_date) : null,
    })
  }

  const candidates: EligibleCandidate[] = []
  const skipReasons: Record<string, number> = {}
  const skip = (reason: string) => { skipReasons[reason] = (skipReasons[reason] ?? 0) + 1 }
  const repeatThreshold = config.defaultRepeatIntervalDays || config.repeatIntervalsDays[0] || 30

  for (const row of custInvRows as Record<string, unknown>[]) {
    const customerId = String(row.id)
    const customerName = String(row.name)
    const meta = metaMap[customerId]
    const ev = latestEventByCust.get(customerId)
    const dates = (row.bill_dates as string[] | null) ?? []
    const lastDate = dates.at(-1) ?? null
    const netPaise = Number(row.net_paise ?? 0)
    const valueBoost = Math.min(250, Math.round(netPaise / 100_000_00))
    const waitingDays = ev ? Math.max(0, daysBetween(ev.contactDate, today)) : 365

    // Respect suppression, Do Not Contact, Business Closed, Invalid Contact
    if (meta?.autoFollowupDisabled || meta?.verificationStatus === "business_closed" || meta?.verificationStatus === "do_not_contact") {
      skip("suppressed_or_disabled")
      continue
    }
    if (meta?.contactSuspendedUntil && meta.contactSuspendedUntil >= today) {
      skip("not_interested_suspended")
      continue
    }

    // 1. Check urgent operational items first (callbacks, complaints, requirements, quotations)
    if (ev && ev.status !== "Completed") {
      if (ev.nextDate && ev.nextDate < today) {
        candidates.push({
          customerId, customerName,
          taskPurpose: `callback:${ev.nextDate}`,
          category: "callback",
          bucket: "urgent",
          priority: meta?.priorityOverride ?? "P1",
          priorityScore: 5400 + Math.min(200, daysBetween(ev.nextDate, today)) + valueBoost,
          dueDate: ev.nextDate,
          purchaseDate: lastDate,
          reasonSummary: `Overdue callback (${ev.nextDate})`,
          nextAction: "Call back immediately",
          waitingDays,
          ownerUserId: meta?.ownerUserId ?? null,
        })
        continue
      }
      if (ev.outcome === "Complaint Received") {
        candidates.push({
          customerId, customerName,
          taskPurpose: `complaint:${ev.contactDate}`,
          category: "complaint",
          bucket: "urgent",
          priority: meta?.priorityOverride ?? "P1",
          priorityScore: 5300 + waitingDays + valueBoost,
          dueDate: today,
          purchaseDate: lastDate,
          reasonSummary: "Unresolved customer complaint",
          nextAction: "Resolve customer complaint",
          waitingDays,
          ownerUserId: meta?.ownerUserId ?? null,
        })
        continue
      }
      if (ev.outcome === "Requirement Received") {
        candidates.push({
          customerId, customerName,
          taskPurpose: `requirement:${ev.contactDate}`,
          category: "requirement",
          bucket: "urgent",
          priority: meta?.priorityOverride ?? "P1",
          priorityScore: 5200 + waitingDays + valueBoost,
          dueDate: today,
          purchaseDate: lastDate,
          reasonSummary: "Urgent customer requirement",
          nextAction: "Process requirement",
          waitingDays,
          ownerUserId: meta?.ownerUserId ?? null,
        })
        continue
      }
      if (ev.nextDate && ev.nextDate === today) {
        candidates.push({
          customerId, customerName,
          taskPurpose: `callback:${ev.nextDate}`,
          category: "callback",
          bucket: "urgent",
          priority: meta?.priorityOverride ?? "P2",
          priorityScore: 4400 + valueBoost,
          dueDate: today,
          purchaseDate: lastDate,
          reasonSummary: "Callback due today",
          nextAction: "Call back today",
          waitingDays,
          ownerUserId: meta?.ownerUserId ?? null,
        })
        continue
      }
      if (ev.outcome === "Quotation Requested" || ev.outcome === "Quotation Sent" || ev.outcome === "Order Expected") {
        if (!ev.nextDate || ev.nextDate <= today) {
          candidates.push({
            customerId, customerName,
            taskPurpose: `quotation:${ev.contactDate}`,
            category: "quotation",
            bucket: "urgent",
            priority: meta?.priorityOverride ?? "P2",
            priorityScore: 4250 + valueBoost,
            dueDate: ev.nextDate ?? today,
            purchaseDate: lastDate,
            reasonSummary: `Pending ${ev.outcome.toLowerCase()}`,
            nextAction: ev.outcome === "Quotation Requested" ? "Prepare & send quotation" : "Follow up quotation / order",
            waitingDays,
            ownerUserId: meta?.ownerUserId ?? null,
          })
          continue
        }
      }
      // Future scheduled callback stays untouched until actionable date
      if (ev.nextDate && ev.nextDate > today) {
        skip("future_callback_scheduled")
        continue
      }
    }

    // 2. Routine customer eligibility (fixed 7-calendar-day grace period!)
    if (dates.length === 0) {
      if (meta?.verificationStatus === "verified") {
        candidates.push({
          customerId, customerName,
          taskPurpose: "prospect:verified",
          category: "new_business",
          bucket: "development",
          priority: meta.priorityOverride ?? "P5",
          priorityScore: 1000 + Math.min(100, waitingDays),
          dueDate: today,
          purchaseDate: null,
          reasonSummary: meta.prospectReason ?? "Product introduction",
          nextAction: "Introduce company & catalogue",
          waitingDays,
          ownerUserId: meta.ownerUserId ?? null,
        })
      } else {
        skip("unverified_prospect")
      }
      continue
    }

    if (dates.length < 3 && lastDate) {
      const daysSince = Math.max(0, daysBetween(lastDate, asOf))
      if (daysSince >= repeatThreshold) {
        candidates.push({
          customerId, customerName,
          taskPurpose: `repeat:${lastDate}`,
          category: "repeat_dev",
          bucket: "development",
          priority: meta?.priorityOverride ?? "P4",
          priorityScore: 2000 + Math.min(180, daysSince) + valueBoost,
          dueDate: today,
          purchaseDate: lastDate,
          reasonSummary: `${dates.length === 1 ? "One-time" : "Two-purchase"} customer (${daysSince}d since last)`,
          nextAction: "Check repeat requirement",
          waitingDays,
          ownerUserId: meta?.ownerUserId ?? null,
        })
      } else {
        skip("repeat_not_yet_due")
      }
      continue
    }

    // 3+ distinct purchase dates: median purchase cycle + FIXED 7-calendar-day grace period
    if (lastDate && dates.length >= 3) {
      const intervals = dates.slice(1).map((d, i) => daysBetween(dates[i], d)).sort((a, b) => a - b)
      const mid = Math.floor(intervals.length / 2)
      const cycle = intervals.length % 2
        ? intervals[mid]
        : Math.round((intervals[mid - 1] + intervals[mid]) / 2)
      const expected = addDaysIso(lastDate, cycle)
      const graceEnd = addDaysIso(expected, 7)

      if (asOf <= graceEnd) {
        skip(asOf > expected ? "within_grace_period" : "active_customer")
        continue
      }
      const overdueDays = Math.max(0, daysBetween(graceEnd, asOf))
      const lastFy = financialYear(lastDate)
      const isCurrentFy = lastFy >= currentFy
      const bucket: AutomationBucket = isCurrentFy ? "recurring" : "reactivation"
      const highValueCurrent = isCurrentFy && (overdueDays >= 14 || netPaise >= 25_000_00)
      const autoPriority: PriorityLevel = highValueCurrent ? "P2" : "P3"
      candidates.push({
        customerId, customerName,
        taskPurpose: `${bucket}:${lastDate}`,
        category: bucket,
        bucket,
        priority: meta?.priorityOverride ?? autoPriority,
        priorityScore: (autoPriority === "P2" ? 4000 : 3000) + Math.min(200, overdueDays) + valueBoost,
        dueDate: today,
        purchaseDate: lastDate,
        reasonSummary: isCurrentFy
          ? `Recurring overdue (${overdueDays}d after grace)`
          : `Reactivation (${overdueDays}d after grace)`,
        nextAction: isCurrentFy ? "Contact for reorder" : "Reactivate customer",
        waitingDays,
        ownerUserId: meta?.ownerUserId ?? null,
      })
    }
  }

  return {
    customersEvaluated: custInvRows.length,
    metaMap,
    candidates,
    skipReasons,
  }
}

export async function runAutomationEngine(
  sql: Sql,
  options: {
    triggerType: "scheduled" | "manual" | "import_reassessment"
    initiatedByUserId: string | null
    initiatedByLabel: string
    previewOnly?: boolean
    force?: boolean
    today?: string
  },
): Promise<{
  run: AutomationRunRecord | null
  plan: AutomationPlanResult
  customersEvaluated: number
}> {
  const today = options.today ?? businessToday()
  const startedAt = Date.now()
  const config = await loadAutomationConfig(sql)

  // Release any stale 'running' lock older than 5 minutes so crashes never deadlock automation
  if (!options.previewOnly) {
    await sql.query(`
      UPDATE automation_runs
         SET status = 'failed', finished_at = now(), error_message = 'Released stale execution lock.'
       WHERE status = 'running' AND started_at < now() - interval '5 minutes'
    `)
  }

  const runId = "autorun-" + randomUUID()
  if (!options.previewOnly) {
    try {
      await sql.query(
        `INSERT INTO automation_runs (id, run_date_ist, trigger_type, initiated_by_user_id, initiated_by_label, status)
         VALUES ($1, $2::date, $3, $4, $5, 'running')`,
        [runId, today, options.triggerType, options.initiatedByUserId, options.initiatedByLabel],
      )
    } catch (err) {
      if ((err as { code?: string })?.code === "23505") {
        throw new Error("An automation run is already in progress. Please wait a moment and try again.")
      }
      throw err
    }
  }

  try {
    const [staffRows, taskRows, evalResult] = await Promise.all([
      sql.query(`SELECT * FROM app_users ORDER BY created_at ASC`),
      sql.query(`SELECT * FROM follow_up_tasks`),
      buildEligibleCandidates(sql, config, today),
    ])

    const staff = (staffRows as Record<string, unknown>[]).map(mapStaffMember)
    const existingTasks = (taskRows as Record<string, unknown>[]).map(mapAutoTask)
    const ownerIds = staff.filter(u => u.role === "owner" && u.active).map(u => u.id)

    const plan = planDailyAutomationRun({
      today,
      config,
      staff,
      existingTasks,
      metaMap: evalResult.metaMap,
      candidates: evalResult.candidates,
      force: options.force,
    })

    // Merge evaluation skip reasons with planner skip reasons
    for (const [k, v] of Object.entries(evalResult.skipReasons)) {
      plan.skipReasons[k] = (plan.skipReasons[k] ?? 0) + v
    }

    if (options.previewOnly) {
      return { run: null, plan, customersEvaluated: evalResult.customersEvaluated }
    }

    if (plan.skippedReason) {
      const durationMs = Date.now() - startedAt
      const updated = await sql.query(
        `UPDATE automation_runs
            SET status = 'skipped', finished_at = now(), duration_ms = $2,
                customers_evaluated = $3, skip_reasons = $4::jsonb, error_message = $5
          WHERE id = $1
          RETURNING *`,
        [runId, durationMs, evalResult.customersEvaluated, JSON.stringify(plan.skipReasons), plan.skippedReason],
      )
      return { run: mapAutomationRun(updated[0] as Record<string, unknown>), plan, customersEvaluated: evalResult.customersEvaluated }
    }

    // 1. Apply carry-forward updates idempotently
    for (const cf of plan.carryForwards) {
      await sql.query(
        `UPDATE follow_up_tasks
            SET carry_forward_count = $2,
                last_carried_forward_date = $3::date,
                original_due_date = COALESCE(original_due_date, $4::date),
                priority = $5,
                updated_at = now()
          WHERE id = $1`,
        [cf.taskId, cf.carryForwardCount, today, cf.originalDueDate, cf.priority],
      )
    }

    // 2. Insert new assigned tasks idempotently & preserve permanent ownership
    let insertedCount = 0
    const newPerStaff = new Map<string, number>()
    for (const a of plan.assignments) {
      const taskId = "autotask-" + randomUUID()
      const res = await sql.query(
        `INSERT INTO follow_up_tasks (
           id, customer_id, status, purchase_date, reason_ids, next_date, task_purpose,
           assigned_user_id, owner_user_id, is_temporary_reassignment,
           due_date, assigned_date, original_due_date, priority, category,
           reason_summary, next_action, source, updated_at, created_at
         ) VALUES (
           $1, $2, 'Pending', $3::date, '[]'::jsonb, $4::date, $5,
           $6, $7, $8,
           $9::date, $10::date, $9::date, $11, $12,
           $13, $14, 'auto', now(), now()
         )
         ON CONFLICT (customer_id, task_purpose) WHERE task_purpose IS NOT NULL AND status <> 'Completed'
         DO NOTHING
         RETURNING id`,
        [
          taskId,
          a.candidate.customerId,
          a.candidate.purchaseDate,
          a.candidate.category === "callback" ? a.candidate.dueDate : null,
          a.candidate.taskPurpose,
          a.assignedUserId,
          a.preserveOwnerUserId ?? a.setNewOwnerUserId,
          a.isTemporaryReassignment,
          a.candidate.dueDate,
          today,
          a.candidate.priority,
          a.candidate.category,
          a.candidate.reasonSummary,
          a.candidate.nextAction,
        ],
      )
      if (!res.length) continue
      insertedCount++
      newPerStaff.set(a.assignedUserId, (newPerStaff.get(a.assignedUserId) ?? 0) + 1)

      // Update customer_follow_up_meta: NEVER overwrite owner_user_id when it's a temporary reassignment
      if (a.isTemporaryReassignment) {
        await sql.query(
          `INSERT INTO customer_follow_up_meta (customer_id, assigned_to, assigned_user_id, assigned_at, updated_at)
           VALUES ($1, $2, $3, now(), now())
           ON CONFLICT (customer_id) DO UPDATE SET
             assigned_to = EXCLUDED.assigned_to,
             assigned_user_id = EXCLUDED.assigned_user_id,
             assigned_at = now(),
             updated_at = now()`,
          [a.candidate.customerId, a.assignedUserName, a.assignedUserId],
        )
      } else {
        await sql.query(
          `INSERT INTO customer_follow_up_meta (
             customer_id, assigned_to, assigned_user_id, assigned_at,
             owner_user_id, owner_assigned_at, updated_at
           ) VALUES ($1, $2, $3, now(), $4, now(), now())
           ON CONFLICT (customer_id) DO UPDATE SET
             assigned_to = EXCLUDED.assigned_to,
             assigned_user_id = EXCLUDED.assigned_user_id,
             assigned_at = now(),
             owner_user_id = COALESCE(customer_follow_up_meta.owner_user_id, EXCLUDED.owner_user_id),
             owner_assigned_at = COALESCE(customer_follow_up_meta.owner_assigned_at, now()),
             updated_at = now()`,
          [a.candidate.customerId, a.assignedUserName, a.assignedUserId, a.setNewOwnerUserId ?? a.assignedUserId],
        )
      }

      await sql.query(
        `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
         VALUES ($1, 'auto_generated', $2, $3, $4, $5::jsonb)`,
        [
          a.candidate.customerId,
          options.initiatedByUserId,
          options.initiatedByLabel,
          a.assignedUserName,
          JSON.stringify({
            runId,
            taskId,
            priority: a.candidate.priority,
            category: a.candidate.category,
            isTemporaryReassignment: a.isTemporaryReassignment,
          }),
        ],
      )
    }

    // 3. Emit duplicate-prevented user-specific notifications
    for (const [uid, count] of newPerStaff.entries()) {
      await createNotification(sql, {
        recipientUserId: uid,
        dedupeKey: `assigned:${uid}:${today}:${count}`,
        kind: "task_assigned",
        title: `${count} new follow-up task${count === 1 ? "" : "s"} assigned`,
        detail: `Check My Tasks for your prioritized follow-ups for ${today}.`,
        targetUrl: "/follow-ups",
      })
    }
    if (plan.alerts.unassignedUrgent > 0) {
      for (const ownerId of ownerIds) {
        await createNotification(sql, {
          recipientUserId: ownerId,
          dedupeKey: `unassigned_urgent:${ownerId}:${today}`,
          kind: "unassigned_urgent",
          title: `${plan.alerts.unassignedUrgent} urgent task(s) unassigned`,
          detail: "No available staff had capacity. Open Task Assignment to review.",
          targetUrl: "/follow-ups",
        })
      }
    }
    if (plan.alerts.unavailableStaff.length > 0) {
      for (const ownerId of ownerIds) {
        await createNotification(sql, {
          recipientUserId: ownerId,
          dedupeKey: `staff_avail:${ownerId}:${today}:${plan.alerts.unavailableStaff.join(",")}`,
          kind: "staff_availability",
          title: "Staff unavailable / on leave",
          detail: `Excluded from today's auto-allocation: ${plan.alerts.unavailableStaff.join(", ")}.`,
          targetUrl: "/settings",
        })
      }
    }

    const totalSkipped = Object.values(plan.skipReasons).reduce((s, n) => s + n, 0)
    const durationMs = Date.now() - startedAt
    const finalStatus = plan.alerts.unassignedUrgent > 0 ? "partial" : "completed"

    const [updated] = await sql.query(
      `UPDATE automation_runs
          SET status = $2, finished_at = now(), duration_ms = $3,
              customers_evaluated = $4, eligible_tasks = $5,
              new_tasks_generated = $6, tasks_carried_forward = $7,
              tasks_assigned = $6, tasks_skipped = $8,
              staff_breakdown = $9::jsonb, skip_reasons = $10::jsonb
        WHERE id = $1
        RETURNING *`,
      [
        runId,
        finalStatus,
        durationMs,
        evalResult.customersEvaluated,
        plan.eligibleCount,
        insertedCount,
        plan.carryForwards.length,
        totalSkipped,
        JSON.stringify(plan.staffBreakdown),
        JSON.stringify(plan.skipReasons),
      ],
    )

    await sql.query(
      `UPDATE follow_up_v2_config
          SET last_successful_run_at = now(), last_run_date_ist = $1::date, updated_at = now()
        WHERE id = 1`,
      [today],
    )
    await sql.query(
      `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
       ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
    )

    return {
      run: mapAutomationRun(updated as Record<string, unknown>),
      plan,
      customersEvaluated: evalResult.customersEvaluated,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Automation run failed."
    const durationMs = Date.now() - startedAt
    await sql.query(
      `UPDATE automation_runs
          SET status = 'failed', finished_at = now(), duration_ms = $2, error_message = $3
        WHERE id = $1`,
      [runId, durationMs, message],
    )
    await sql.query(
      `UPDATE follow_up_v2_config SET last_failed_run_at = now(), updated_at = now() WHERE id = 1`,
    )
    const ownerRows = await sql.query(`SELECT id FROM app_users WHERE role = 'owner' AND active = true`)
    for (const row of ownerRows as Array<{ id: string }>) {
      await createNotification(sql, {
        recipientUserId: row.id,
        dedupeKey: `auto_failed:${row.id}:${runId}`,
        kind: "automation_failed",
        title: "Daily automation run failed",
        detail: message,
        targetUrl: "/follow-ups",
      })
    }
    throw err
  }
}

/**
 * Reassess follow-up tasks after an invoice import:
 * - Closes ONLY pure purchase-related tasks (recurring, reactivation, repeat_dev, new_business)
 *   when a newer invoice date is confirmed after the task's purchase_date.
 * - NEVER closes unrelated callbacks, complaints, requirements, or quotations.
 */
export async function reassessAfterInvoiceImport(
  sql: Sql,
  affectedCustomerIds: string[],
  userId: string,
): Promise<{ autoResolved: number }> {
  const uniqueIds = [...new Set(affectedCustomerIds.filter(Boolean))]
  if (!uniqueIds.length) return { autoResolved: 0 }

  const res = await sql.query(
    `UPDATE follow_up_tasks t
        SET status = 'Completed',
            completed_at = now(),
            completed_by_user_id = $2,
            updated_at = now()
      FROM (
        SELECT customer_id, max(bill_date) AS latest_bill
          FROM invoices
         WHERE customer_id = ANY($1::text[])
         GROUP BY customer_id
      ) inv
      WHERE t.customer_id = inv.customer_id
        AND t.status <> 'Completed'
        AND t.category IN ('recurring', 'reactivation', 'repeat_dev', 'new_business')
        AND (t.purchase_date IS NULL OR inv.latest_bill > t.purchase_date)
      RETURNING t.id, t.customer_id`,
    [uniqueIds, userId],
  )

  for (const row of res as Array<{ id: string; customer_id: string }>) {
    await sql.query(
      `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, details)
       VALUES ($1, 'auto_resolved', $2, 'system-import', $3::jsonb)`,
      [row.customer_id, userId, JSON.stringify({ taskId: row.id, reason: "Confirmed new invoice" })],
    )
  }

  return { autoResolved: res.length }
}
