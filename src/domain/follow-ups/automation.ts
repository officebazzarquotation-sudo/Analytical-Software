import { addDays, kolkataDate, toDay } from "../dates"
import type {
  AutoTaskRecord,
  CustomerFollowUpMeta,
  FollowUpV2Config,
  PriorityLevel,
  StaffAutomationMember,
} from "../types"

export type AutomationBucket = "recurring" | "reactivation" | "development" | "urgent"

export interface CategoryQuotas {
  recurring: number
  reactivation: number
  development: number
}

export interface EligibleCandidate {
  customerId: string
  customerName: string
  taskPurpose: string
  category:
    | "callback"
    | "complaint"
    | "requirement"
    | "quotation"
    | "recurring"
    | "reactivation"
    | "repeat_dev"
    | "new_business"
  bucket: AutomationBucket
  priority: PriorityLevel
  priorityScore: number
  dueDate: string
  purchaseDate: string | null
  reasonSummary: string
  nextAction: string
  waitingDays: number
  ownerUserId: string | null
}

export interface StaffCapacityState {
  user: StaffAutomationMember
  quotas: CategoryQuotas
  carriedForwardIds: Set<string>
  existingActionableIds: Set<string>
  dueCallbackIds: Set<string>
  completedTodayIds: Set<string>
  assignedTodayCount: number
  workloadCount: number
  remainingCapacity: number
  assignedByBucket: Record<AutomationBucket, number>
  newlyAssigned: EligibleCandidate[]
  newlyAssignedUrgentTemp: EligibleCandidate[]
}

export interface CarryForwardPlan {
  taskId: string
  customerId: string
  assignedUserId: string | null
  originalDueDate: string | null
  carryForwardCount: number
  priority: PriorityLevel
}

export interface PlannedAssignment {
  candidate: EligibleCandidate
  assignedUserId: string
  assignedUserName: string
  isTemporaryReassignment: boolean
  preserveOwnerUserId: string | null
  setNewOwnerUserId: string | null
}

export interface AutomationPlanResult {
  runDateIst: string
  skippedReason: string | null
  eligibleCount: number
  carryForwards: CarryForwardPlan[]
  assignments: PlannedAssignment[]
  backlog: Array<{ candidate: EligibleCandidate; reason: string }>
  skipReasons: Record<string, number>
  staffBreakdown: Record<string, {
    userId: string
    name: string
    target: number
    carriedForward: number
    completedToday: number
    assignedNew: number
    remainingCapacity: number
    byCategory: Record<string, number>
  }>
  alerts: {
    unassignedUrgent: number
    overloadedStaff: string[]
    unavailableStaff: string[]
  }
}

export function isWorkingDayIst(dateStr: string, workingDays: number[] = [1, 2, 3, 4, 5, 6], holidays: string[] = []): boolean {
  const dow = toDay(dateStr).getUTCDay()
  if (!workingDays.includes(dow)) return false
  if (holidays.includes(dateStr)) return false
  return true
}

export function addWorkingDaysWithHolidays(
  startDate: string,
  count: number,
  workingDays: number[] = [1, 2, 3, 4, 5, 6],
  holidays: string[] = [],
): string {
  if (count <= 0) return startDate
  const allowed = new Set(workingDays.length ? workingDays : [1, 2, 3, 4, 5, 6])
  const holidaySet = new Set(holidays)
  let cursor = startDate
  let added = 0
  let safety = 0
  while (added < count && safety < 730) {
    cursor = addDays(cursor, 1)
    const dow = toDay(cursor).getUTCDay()
    if (allowed.has(dow) && !holidaySet.has(cursor)) added++
    safety++
  }
  return cursor
}

/**
 * Deterministic largest-remainder rounding for per-staff category quotas.
 * Example: target 20 with weights 10/5/5 -> { recurring: 10, reactivation: 5, development: 5 }.
 * Example: target 10 with weights 10/5/5 -> { recurring: 5, reactivation: 3, development: 2 } when overridden or rounded deterministically.
 */
export function computeDeterministicQuotas(
  target: number,
  weights: CategoryQuotas,
  overrides?: { recurring?: number | null; reactivation?: number | null; development?: number | null },
): CategoryQuotas {
  const safeTarget = Math.max(0, Math.trunc(target))
  if (safeTarget === 0) return { recurring: 0, reactivation: 0, development: 0 }

  if (
    overrides &&
    typeof overrides.recurring === "number" &&
    typeof overrides.reactivation === "number" &&
    typeof overrides.development === "number"
  ) {
    const sum = overrides.recurring + overrides.reactivation + overrides.development
    if (sum === safeTarget) {
      return {
        recurring: Math.max(0, Math.trunc(overrides.recurring)),
        reactivation: Math.max(0, Math.trunc(overrides.reactivation)),
        development: Math.max(0, Math.trunc(overrides.development)),
      }
    }
    if (sum > 0) {
      return scaleLargestRemainder(safeTarget, {
        recurring: Math.max(0, overrides.recurring),
        reactivation: Math.max(0, overrides.reactivation),
        development: Math.max(0, overrides.development),
      })
    }
  }

  return scaleLargestRemainder(safeTarget, weights)
}

function scaleLargestRemainder(target: number, weights: CategoryQuotas): CategoryQuotas {
  const keys: Array<keyof CategoryQuotas> = ["recurring", "reactivation", "development"]
  const totalWeight = weights.recurring + weights.reactivation + weights.development
  if (totalWeight <= 0) {
    const base = Math.floor(target / 3)
    const rem = target - base * 3
    return {
      recurring: base + (rem >= 1 ? 1 : 0),
      reactivation: base + (rem >= 2 ? 1 : 0),
      development: base,
    }
  }

  const raw = keys.map(key => {
    const exact = (weights[key] / totalWeight) * target
    const floored = Math.floor(exact)
    return { key, floored, remainder: exact - floored }
  })
  let remaining = target - raw.reduce((s, r) => s + r.floored, 0)
  // Deterministic tie-breaker: recurring > reactivation > development
  raw.sort((a, b) => b.remainder - a.remainder || keys.indexOf(a.key) - keys.indexOf(b.key))
  for (let i = 0; i < raw.length && remaining > 0; i++) {
    raw[i].floored += 1
    remaining--
  }
  const out: CategoryQuotas = { recurring: 0, reactivation: 0, development: 0 }
  for (const r of raw) out[r.key] = r.floored
  return out
}

export function isEligibleAutomationStaff(member: StaffAutomationMember): boolean {
  return (
    member.role === "staff" &&
    member.active &&
    member.automationEnabled &&
    member.availabilityStatus === "available" &&
    member.dailyTaskTarget > 0
  )
}

export function taskCompletedOnDateIst(task: AutoTaskRecord, dateIst: string): boolean {
  if (task.status !== "Completed") return false
  if (task.completedAt) {
    const d = new Date(task.completedAt)
    if (!Number.isNaN(d.valueOf()) && kolkataDate(d) === dateIst) return true
  }
  if (task.updatedAt) {
    const d = new Date(task.updatedAt)
    if (!Number.isNaN(d.valueOf()) && kolkataDate(d) === dateIst) return true
  }
  return false
}

export function isTaskActionableOnDate(task: AutoTaskRecord, today: string): boolean {
  if (task.status === "Completed") return false
  // Future scheduled callbacks stay Scheduled until their actionable date arrives.
  if (task.status === "Scheduled" && task.nextDate && task.nextDate > today) return false
  if (task.dueDate && task.dueDate > today && task.status === "Scheduled") return false
  return true
}

export function bucketForTaskCategory(category: string | null): AutomationBucket {
  if (category === "callback" || category === "complaint" || category === "requirement" || category === "quotation") {
    return "urgent"
  }
  if (category === "recurring") return "recurring"
  if (category === "reactivation") return "reactivation"
  return "development"
}

export function buildStaffCapacityStates(
  staff: StaffAutomationMember[],
  tasks: AutoTaskRecord[],
  config: FollowUpV2Config,
  today: string,
): Map<string, StaffCapacityState> {
  const weights: CategoryQuotas = {
    recurring: config.allocationRecurring,
    reactivation: config.allocationReactivation,
    development: config.allocationDevelopment,
  }
  const states = new Map<string, StaffCapacityState>()
  for (const user of staff) {
    if (user.role !== "staff") continue
    const quotas = computeDeterministicQuotas(user.dailyTaskTarget, weights, {
      recurring: user.allocationRecurring,
      reactivation: user.allocationReactivation,
      development: user.allocationDevelopment,
    })
    states.set(user.id, {
      user,
      quotas,
      carriedForwardIds: new Set(),
      existingActionableIds: new Set(),
      dueCallbackIds: new Set(),
      completedTodayIds: new Set(),
      assignedTodayCount: 0,
      workloadCount: 0,
      remainingCapacity: user.dailyTaskTarget,
      assignedByBucket: { urgent: 0, recurring: 0, reactivation: 0, development: 0 },
      newlyAssigned: [],
      newlyAssignedUrgentTemp: [],
    })
  }

  for (const task of tasks) {
    const uid = task.assignedUserId
    if (!uid) continue
    const s = states.get(uid)
    if (!s) continue

    const doneToday = taskCompletedOnDateIst(task, today)
    if (doneToday) {
      s.completedTodayIds.add(task.id)
    }

    if (task.assignedDate === today) {
      s.assignedTodayCount++
    }

    if (isTaskActionableOnDate(task, today)) {
      s.existingActionableIds.add(task.id)
      const isCarried = Boolean(
        (task.dueDate && task.dueDate < today) ||
        (task.assignedDate && task.assignedDate < today),
      )
      if (isCarried) s.carriedForwardIds.add(task.id)
      if (task.nextDate && task.nextDate <= today) s.dueCallbackIds.add(task.id)
      s.assignedByBucket[bucketForTaskCategory(task.category)]++
    }
  }

  for (const s of states.values()) {
    // Union avoids double-counting tasks that are both assigned today and completed today
    const counted = new Set<string>([...s.existingActionableIds, ...s.completedTodayIds])
    s.workloadCount = counted.size
    s.remainingCapacity = Math.max(0, s.user.dailyTaskTarget - s.workloadCount)
  }

  return states
}

function priorityRank(p: PriorityLevel): number {
  return { P1: 1, P2: 2, P3: 3, P4: 4, P5: 5 }[p]
}

export function planDailyAutomationRun(input: {
  today: string
  config: FollowUpV2Config
  staff: StaffAutomationMember[]
  existingTasks: AutoTaskRecord[]
  metaMap: Record<string, CustomerFollowUpMeta>
  candidates: EligibleCandidate[]
  force?: boolean
}): AutomationPlanResult {
  const { today, config, staff, existingTasks, metaMap, candidates, force = false } = input
  const workingDays = config.workingDays ?? [1, 2, 3, 4, 5, 6]
  const holidays = config.holidays ?? []
  const skipReasons: Record<string, number> = {}
  const bumpSkip = (reason: string) => { skipReasons[reason] = (skipReasons[reason] ?? 0) + 1 }

  const unavailableStaff = staff
    .filter(m => m.role === "staff" && m.automationEnabled && m.active && m.availabilityStatus !== "available")
    .map(m => m.name)

  // Guard: paused or non-working day (unless Owner manually clicks Run Automation Now)
  if (!force) {
    if (config.automationEnabled === false) {
      return emptyPlan(today, "Automation is paused by Owner.", skipReasons, unavailableStaff)
    }
    if (!isWorkingDayIst(today, workingDays, holidays)) {
      const isHol = holidays.includes(today)
      return emptyPlan(today, isHol ? `Holiday (${today})` : "Non-working day", skipReasons, unavailableStaff)
    }
  }

  const states = buildStaffCapacityStates(staff, existingTasks, config, today)
  const eligibleStaff = staff.filter(isEligibleAutomationStaff)
  const eligibleUserIds = new Set(eligibleStaff.map(m => m.id))

  // 1. Carry forward unfinished actionable tasks (idempotent per IST business day)
  const carryForwards: CarryForwardPlan[] = []
  if (config.autoCarryForwardEnabled !== false) {
    for (const task of existingTasks) {
      if (!isTaskActionableOnDate(task, today)) continue
      const duePast = Boolean(task.dueDate && task.dueDate < today)
      const assignedPast = Boolean(task.assignedDate && task.assignedDate < today)
      if (!duePast && !assignedPast) continue
      if (task.lastCarriedForwardDate === today) continue
      carryForwards.push({
        taskId: task.id,
        customerId: task.customerId,
        assignedUserId: task.assignedUserId,
        originalDueDate: task.originalDueDate ?? task.dueDate ?? task.assignedDate,
        carryForwardCount: task.carryForwardCount + 1,
        priority: (task.priority ?? "P3") as PriorityLevel,
      })
    }
  }

  // Deduplicate candidates against existing open tasks for the same customer + taskPurpose
  const openPurposeKeys = new Set<string>()
  const openCustomers = new Set<string>()
  for (const task of existingTasks) {
    if (task.status !== "Completed") {
      if (task.taskPurpose) openPurposeKeys.add(`${task.customerId}::${task.taskPurpose}`)
      openCustomers.add(task.customerId)
    }
  }

  const freshCandidates = candidates.filter(c => {
    const key = `${c.customerId}::${c.taskPurpose}`
    if (openPurposeKeys.has(key)) {
      bumpSkip("duplicate_open_task")
      return false
    }
    return true
  })

  // Sort strictly by Priority (P1 -> P5), then waiting-time anti-starvation, then priorityScore
  const sorted = [...freshCandidates].sort((a, b) =>
    priorityRank(a.priority) - priorityRank(b.priority) ||
    b.priorityScore - a.priorityScore ||
    b.waitingDays - a.waitingDays ||
    a.customerName.localeCompare(b.customerName),
  )

  const assignments: PlannedAssignment[] = []
  const backlog: Array<{ candidate: EligibleCandidate; reason: string }> = []
  const assignedCustomersInRun = new Set<string>()

  const pickBestAvailable = (
    bucket: AutomationBucket,
    respectQuota: boolean,
    allowOverCapacity: boolean,
  ): StaffCapacityState | null => {
    let best: StaffCapacityState | null = null
    let bestKey = Number.POSITIVE_INFINITY
    for (const member of eligibleStaff) {
      const s = states.get(member.id)!
      if (!allowOverCapacity && s.remainingCapacity <= 0) continue
      if (respectQuota && bucket !== "urgent") {
        const cap = s.quotas[bucket]
        if (s.assignedByBucket[bucket] >= cap) continue
      }
      // Workload balancing score: prioritize lower utilization ratio, then lower bucket count
      const ratio = s.user.dailyTaskTarget > 0 ? s.workloadCount / s.user.dailyTaskTarget : 1
      const bucketCount = s.assignedByBucket[bucket]
      const score = config.workloadBalancingEnabled !== false
        ? ratio * 1000 + bucketCount * 10 + s.workloadCount
        : bucketCount * 10 + s.workloadCount
      if (score < bestKey) {
        bestKey = score
        best = s
      }
    }
    return best
  }

  const recordPick = (
    cand: EligibleCandidate,
    target: StaffCapacityState,
    isTemp: boolean,
    permanentOwnerId: string | null,
  ) => {
    target.assignedByBucket[cand.bucket]++
    target.workloadCount++
    target.remainingCapacity = Math.max(0, target.user.dailyTaskTarget - target.workloadCount)
    target.newlyAssigned.push(cand)
    if (isTemp) target.newlyAssignedUrgentTemp.push(cand)
    assignedCustomersInRun.add(cand.customerId)
    assignments.push({
      candidate: cand,
      assignedUserId: target.user.id,
      assignedUserName: target.user.name,
      isTemporaryReassignment: isTemp,
      preserveOwnerUserId: permanentOwnerId,
      setNewOwnerUserId: permanentOwnerId ? null : target.user.id,
    })
  }

  if (config.autoAssignEnabled === false) {
    for (const cand of sorted) {
      backlog.push({ candidate: cand, reason: "auto_assign_disabled" })
      bumpSkip("auto_assign_disabled")
    }
  } else {
    for (const cand of sorted) {
      if (assignedCustomersInRun.has(cand.customerId)) {
        bumpSkip("already_assigned_same_run")
        continue
      }
      const meta = metaMap[cand.customerId]
      const ownerId = cand.ownerUserId ?? meta?.ownerUserId ?? null
      const isUrgent = cand.priority === "P1" || cand.bucket === "urgent"

      // 1. Respect permanent customer ownership when enabled
      if (config.ownershipPreferenceEnabled !== false && ownerId) {
        const ownerState = states.get(ownerId)
        if (ownerState && eligibleUserIds.has(ownerId)) {
          if (isUrgent || ownerState.remainingCapacity > 0) {
            recordPick(cand, ownerState, false, ownerId)
            continue
          }
          // Owner reached daily capacity for routine task -> retain in backlog (do NOT steal ownership)
          backlog.push({ candidate: cand, reason: "owner_at_capacity" })
          bumpSkip("owner_at_capacity")
          continue
        }
        // Owner is unavailable / on leave / excluded
        if (isUrgent) {
          const temp = pickBestAvailable(cand.bucket, false, false) ?? pickBestAvailable(cand.bucket, false, true)
          if (temp) {
            recordPick(cand, temp, true, ownerId)
            continue
          }
        }
        backlog.push({ candidate: cand, reason: "owner_unavailable" })
        bumpSkip("owner_unavailable")
        continue
      }

      // 2. Unassigned customer: try strict category quota first, then redistribute unused capacity!
      let target = pickBestAvailable(cand.bucket, true, false)
      if (!target) target = pickBestAvailable(cand.bucket, false, false)
      // P1 urgent tasks MUST still be assigned even if everyone reached daily target
      if (!target && isUrgent) target = pickBestAvailable(cand.bucket, false, true)

      if (!target) {
        backlog.push({ candidate: cand, reason: eligibleStaff.length === 0 ? "no_available_staff" : "team_at_capacity" })
        bumpSkip(eligibleStaff.length === 0 ? "no_available_staff" : "team_at_capacity")
        continue
      }

      recordPick(cand, target, false, null)
    }
  }

  // Build final staff breakdown & alerts
  const staffBreakdown: AutomationPlanResult["staffBreakdown"] = {}
  const overloadedStaff: string[] = []
  for (const [uid, s] of states.entries()) {
    const byCategory: Record<string, number> = {}
    for (const c of s.newlyAssigned) {
      byCategory[c.category] = (byCategory[c.category] ?? 0) + 1
    }
    staffBreakdown[uid] = {
      userId: uid,
      name: s.user.name,
      target: s.user.dailyTaskTarget,
      carriedForward: s.carriedForwardIds.size,
      completedToday: s.completedTodayIds.size,
      assignedNew: s.newlyAssigned.length,
      remainingCapacity: s.remainingCapacity,
      byCategory,
    }
    if (s.user.dailyTaskTarget > 0 && s.workloadCount > s.user.dailyTaskTarget) {
      overloadedStaff.push(s.user.name)
    }
  }

  const unassignedUrgent = backlog.filter(b => b.candidate.priority === "P1").length

  return {
    runDateIst: today,
    skippedReason: null,
    eligibleCount: freshCandidates.length,
    carryForwards,
    assignments,
    backlog,
    skipReasons,
    staffBreakdown,
    alerts: {
      unassignedUrgent,
      overloadedStaff,
      unavailableStaff,
    },
  }
}

function emptyPlan(
  runDateIst: string,
  skippedReason: string,
  skipReasons: Record<string, number>,
  unavailableStaff: string[],
): AutomationPlanResult {
  return {
    runDateIst,
    skippedReason,
    eligibleCount: 0,
    carryForwards: [],
    assignments: [],
    backlog: [],
    skipReasons,
    staffBreakdown: {},
    alerts: { unassignedUrgent: 0, overloadedStaff: [], unavailableStaff },
  }
}
