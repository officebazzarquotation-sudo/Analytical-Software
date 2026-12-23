import { describe, expect, it } from "vitest"
import {
  addWorkingDaysWithHolidays,
  buildStaffCapacityStates,
  computeDeterministicQuotas,
  isWorkingDayIst,
  planDailyAutomationRun,
  type EligibleCandidate,
} from "../../src/domain/follow-ups/automation"
import { DEFAULT_V2_CONFIG } from "../../src/domain/follow-ups/v2"
import type { AutoTaskRecord, StaffAutomationMember } from "../../src/domain/types"

const TODAY = "2026-12-23" // Wednesday

function mkStaff(overrides: Partial<StaffAutomationMember> & { id: string; name: string }): StaffAutomationMember {
  return {
    email: overrides.name.toLowerCase(),
    role: "staff",
    active: true,
    dailyTaskTarget: 20,
    automationEnabled: true,
    availabilityStatus: "available",
    allocationRecurring: null,
    allocationReactivation: null,
    allocationDevelopment: null,
    ...overrides,
  }
}

function mkTask(overrides: Partial<AutoTaskRecord> & { id: string; customerId: string }): AutoTaskRecord {
  return {
    status: "Pending",
    purchaseDate: null,
    reasonIds: [],
    latestEventId: null,
    nextDate: null,
    taskPurpose: "recurring:2026-11-01",
    assignedUserId: null,
    ownerUserId: null,
    isTemporaryReassignment: false,
    dueDate: TODAY,
    assignedDate: TODAY,
    originalDueDate: TODAY,
    carryForwardCount: 0,
    lastCarriedForwardDate: null,
    priority: "P2",
    category: "recurring",
    reasonSummary: "Overdue",
    nextAction: "Call",
    source: "auto",
    completedAt: null,
    completedByUserId: null,
    updatedAt: null,
    ...overrides,
  }
}

function mkCand(idx: number, overrides: Partial<EligibleCandidate> = {}): EligibleCandidate {
  return {
    customerId: `cust-${idx}`,
    customerName: `Customer ${String(idx).padStart(3, "0")}`,
    taskPurpose: `recurring:${TODAY}:${idx}`,
    category: "recurring",
    bucket: "recurring",
    priority: "P3",
    priorityScore: 3000 - idx,
    dueDate: TODAY,
    purchaseDate: "2026-11-01",
    reasonSummary: "Recurring overdue",
    nextAction: "Contact",
    waitingDays: 10,
    ownerUserId: null,
    ...overrides,
  }
}

const TEAM: StaffAutomationMember[] = [
  mkStaff({ id: "owner", name: "Owner", role: "owner", dailyTaskTarget: 0, automationEnabled: false, availabilityStatus: "excluded" }),
  mkStaff({ id: "staff", name: "Staff", dailyTaskTarget: 0, automationEnabled: false, availabilityStatus: "excluded" }),
  mkStaff({ id: "u-shanaz", name: "Shanaz", dailyTaskTarget: 20, allocationRecurring: 10, allocationReactivation: 5, allocationDevelopment: 5 }),
  mkStaff({ id: "u-divya", name: "Divya", dailyTaskTarget: 20, allocationRecurring: 10, allocationReactivation: 5, allocationDevelopment: 5 }),
  mkStaff({ id: "u-sowmiya", name: "Sowmiya", dailyTaskTarget: 20, allocationRecurring: 10, allocationReactivation: 5, allocationDevelopment: 5 }),
  mkStaff({ id: "u-rafiya", name: "Rafiya", dailyTaskTarget: 10, allocationRecurring: 5, allocationReactivation: 3, allocationDevelopment: 2 }),
]

describe("Intelligent Automated Follow-up Task Management (V3)", () => {
  it("computes deterministic quotas matching 20 -> 10/5/5, 10 -> 5/3/2, and total capacity = 70", () => {
    const weights = { recurring: 10, reactivation: 5, development: 5 }
    expect(computeDeterministicQuotas(20, weights)).toEqual({ recurring: 10, reactivation: 5, development: 5 })
    expect(computeDeterministicQuotas(10, weights, { recurring: 5, reactivation: 3, development: 2 })).toEqual({
      recurring: 5, reactivation: 3, development: 2,
    })
    const total = TEAM.filter(m => m.role === "staff" && m.automationEnabled).reduce((s, m) => s + m.dailyTaskTarget, 0)
    expect(total).toBe(70)
  })

  it("skips Sundays and Owner-configured holidays for Asia/Kolkata scheduling", () => {
    // 2026-12-25 holiday, 2026-12-27 Sunday
    const holidays = ["2026-12-25"]
    expect(isWorkingDayIst("2026-12-25", [1, 2, 3, 4, 5, 6], holidays)).toBe(false)
    expect(isWorkingDayIst("2026-12-27", [1, 2, 3, 4, 5, 6], holidays)).toBe(false)
    expect(isWorkingDayIst("2026-12-26", [1, 2, 3, 4, 5, 6], holidays)).toBe(true)
    // From Thu 2026-12-24 +2 working days skipping Fri holiday & Sun -> Mon 2026-12-28
    expect(addWorkingDaysWithHolidays("2026-12-24", 2, [1, 2, 3, 4, 5, 6], holidays)).toBe("2026-12-28")
  })

  it("balances workloads matching Section 7 example (5/12/0/4 pending -> 15/8/20/6 new = 49 total)", () => {
    const existingTasks: AutoTaskRecord[] = [
      ...Array.from({ length: 5 }, (_, i) => mkTask({ id: `s-${i}`, customerId: `es-${i}`, assignedUserId: "u-shanaz", taskPurpose: `p-es-${i}` })),
      ...Array.from({ length: 12 }, (_, i) => mkTask({ id: `d-${i}`, customerId: `ed-${i}`, assignedUserId: "u-divya", taskPurpose: `p-ed-${i}` })),
      ...Array.from({ length: 4 }, (_, i) => mkTask({ id: `r-${i}`, customerId: `er-${i}`, assignedUserId: "u-rafiya", taskPurpose: `p-er-${i}` })),
    ]
    const candidates = Array.from({ length: 80 }, (_, i) => mkCand(i))
    const plan = planDailyAutomationRun({
      today: TODAY,
      config: DEFAULT_V2_CONFIG,
      staff: TEAM,
      existingTasks,
      metaMap: {},
      candidates,
    })

    // Owner and legacy Staff MUST receive 0 tasks
    expect(plan.assignments.filter(a => a.assignedUserId === "owner" || a.assignedUserId === "staff")).toHaveLength(0)
    // Exact remaining capacity filled: 15 + 8 + 20 + 6 = 49 new tasks (total workload = 70)
    expect(plan.staffBreakdown["u-shanaz"].assignedNew).toBe(15)
    expect(plan.staffBreakdown["u-divya"].assignedNew).toBe(8)
    expect(plan.staffBreakdown["u-sowmiya"].assignedNew).toBe(20)
    expect(plan.staffBreakdown["u-rafiya"].assignedNew).toBe(6)
    expect(plan.assignments).toHaveLength(49)
  })

  it("does not replenish completed tasks beyond daily target when run multiple times on same day", () => {
    const completedToday: AutoTaskRecord[] = Array.from({ length: 10 }, (_, i) =>
      mkTask({
        id: `raf-done-${i}`,
        customerId: `rd-${i}`,
        assignedUserId: "u-rafiya",
        status: "Completed",
        completedAt: `${TODAY}T05:00:00Z`,
        taskPurpose: `p-rd-${i}`,
      }),
    )
    const states = buildStaffCapacityStates(TEAM, completedToday, DEFAULT_V2_CONFIG, TODAY)
    expect(states.get("u-rafiya")?.completedTodayIds.size).toBe(10)
    expect(states.get("u-rafiya")?.remainingCapacity).toBe(0)
  })

  it("preserves permanent owner and uses temporary reassignment for urgent P1 when owner is on leave", () => {
    const teamWithLeave = TEAM.map(m => m.id === "u-divya" ? { ...m, availabilityStatus: "on_leave" as const } : m)
    const candidates = [
      mkCand(1, {
        customerId: "c-urgent",
        category: "complaint",
        bucket: "urgent",
        priority: "P1",
        ownerUserId: "u-divya",
      }),
      mkCand(2, {
        customerId: "c-routine",
        category: "recurring",
        bucket: "recurring",
        priority: "P3",
        ownerUserId: "u-divya",
      }),
    ]
    const plan = planDailyAutomationRun({
      today: TODAY,
      config: DEFAULT_V2_CONFIG,
      staff: teamWithLeave,
      existingTasks: [],
      metaMap: {},
      candidates,
    })

    const urgentAssignment = plan.assignments.find(a => a.candidate.customerId === "c-urgent")
    expect(urgentAssignment).toBeDefined()
    expect(urgentAssignment?.assignedUserId).not.toBe("u-divya")
    expect(urgentAssignment?.isTemporaryReassignment).toBe(true)
    expect(urgentAssignment?.preserveOwnerUserId).toBe("u-divya")
    expect(urgentAssignment?.setNewOwnerUserId).toBeNull()

    // Routine task for on-leave owner stays in backlog rather than stealing ownership
    expect(plan.backlog.find(b => b.candidate.customerId === "c-routine")?.reason).toBe("owner_unavailable")
  })

  it("prevents duplicate open tasks and does not generate unnecessary tasks when pool < capacity", () => {
    const existingTasks = [
      mkTask({ id: "open-1", customerId: "cust-0", taskPurpose: `recurring:${TODAY}:0`, assignedUserId: "u-shanaz" }),
    ]
    const candidates = [mkCand(0), mkCand(1), mkCand(2)]
    const plan = planDailyAutomationRun({
      today: TODAY,
      config: DEFAULT_V2_CONFIG,
      staff: TEAM,
      existingTasks,
      metaMap: {},
      candidates,
    })
    expect(plan.skipReasons.duplicate_open_task).toBe(1)
    expect(plan.assignments).toHaveLength(2)
  })
})
