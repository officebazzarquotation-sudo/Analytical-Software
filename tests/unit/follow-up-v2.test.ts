import { describe, expect, it } from "vitest"
import { makeInvoice } from "../../src/data/demo/seed"
import {
  addWorkingDays,
  buildFollowUpV2Records,
  computeAutoAllocationPlan,
  computeMarketingPerformance,
  computeSuggestedFollowUp,
  DEFAULT_V2_CONFIG,
  effectiveCoverageDate,
  LAST_PURCHASE_BUCKETS,
  lastPurchaseBucket,
  mapOutcomeToLegacyResponse,
} from "../../src/domain/follow-ups/v2"
import { customerOverview } from "../../src/services/selectors"
import { FOLLOW_UP_OUTCOMES, type Customer, type DemoState, type FollowUpEvent } from "../../src/domain/types"

const TODAY = "2026-12-19"

function mkCustomer(id: string, name: string, email = "", mobile = "9876543210"): Customer {
  return { id, name, city: "Chennai", email, mobileNumbers: mobile ? [mobile] : [] }
}

function mkState(overrides: Partial<DemoState> = {}): DemoState {
  return {
    version: 2,
    mode: "live",
    coverageStart: { invoice: "2026-04-01" },
    coverage: { invoice: TODAY, items: TODAY },
    customers: [],
    invoices: [],
    followUps: [],
    imports: [],
    readNotifications: [],
    settings: {
      companyName: "OB Analytical",
      financialYear: 2026,
      amountType: "gross",
      dateFormat: "DD/MM/YYYY",
      theme: "dark",
    },
    invoiceItems: [],
    products: [],
    categories: [],
    customerMeta: {},
    followUpV2Config: DEFAULT_V2_CONFIG,
    ...overrides,
  }
}

describe("Follow-up Management V2", () => {
  it("classifies all 6 customer segments dynamically without hiding previous FY overdue customers", () => {
    const cCurrentOverdue = mkCustomer("c1", "Current FY Overdue Co")
    const cReactivation = mkCustomer("c2", "Prev FY Lapsed Co")
    const cOneTime = mkCustomer("c3", "One Time Buyer")
    const cTwoDate = mkCustomer("c4", "Two Date Buyer")
    const cProspectUnverified = mkCustomer("c5", "Unverified Prospect")
    const cProspectVerified = mkCustomer("c6", "Verified Prospect")
    const cGrace = mkCustomer("c7", "Grace Period Co")
    const cActive = mkCustomer("c8", "Active Recurring Co")

    const state = mkState({
      customers: [
        cCurrentOverdue, cReactivation, cOneTime, cTwoDate,
        cProspectUnverified, cProspectVerified, cGrace, cActive,
      ],
      invoices: [
        // Current FY overdue: cycle 10d, last 2026-11-20, expected 2026-11-30, graceEnd 2026-12-07 -> 12d overdue
        makeInvoice(cCurrentOverdue, "B1", "2026-10-31", 1000, 0),
        makeInvoice(cCurrentOverdue, "B2", "2026-11-10", 1000, 0),
        makeInvoice(cCurrentOverdue, "B3", "2026-11-20", 1000, 0),
        // Previous FY overdue (last purchase 2026-02-20, FY 2025-26) -> MUST be reactivation, NOT hidden!
        makeInvoice(cReactivation, "B4", "2026-01-01", 1500, 0),
        makeInvoice(cReactivation, "B5", "2026-01-25", 1500, 0),
        makeInvoice(cReactivation, "B6", "2026-02-20", 1500, 0),
        // One-time buyer (49d ago -> due for 30d repeat dev)
        makeInvoice(cOneTime, "B7", "2026-10-31", 2000, 0),
        // Two-date buyer (10d ago -> NOT yet due for 30d repeat dev)
        makeInvoice(cTwoDate, "B8", "2026-11-20", 2000, 0),
        makeInvoice(cTwoDate, "B9", "2026-12-09", 2000, 0),
        // Grace period: cycle 10d, last 2026-12-05, expected 2026-12-15, graceEnd 2026-12-22 -> on 2026-12-19 day 4 of grace
        makeInvoice(cGrace, "B10", "2026-11-15", 1000, 0),
        makeInvoice(cGrace, "B11", "2026-11-25", 1000, 0),
        makeInvoice(cGrace, "B12", "2026-12-05", 1000, 0),
        // Active: cycle 10d, last 2026-12-15, expected 2026-12-25
        makeInvoice(cActive, "B13", "2026-11-25", 1000, 0),
        makeInvoice(cActive, "B14", "2026-12-05", 1000, 0),
        makeInvoice(cActive, "B15", "2026-12-15", 1000, 0),
      ],
      customerMeta: {
        c6: {
          customerId: "c6", assignedTo: null, priorityOverride: null,
          verificationStatus: "verified", verificationNotes: "",
          prospectReason: "Product introduction", contactSuspendedUntil: null, autoFollowupDisabled: false,
        },
      },
    })

    const overview = customerOverview(state, TODAY)
    const byId = new Map(buildFollowUpV2Records(state, overview, TODAY).map(r => [r.customerId, r]))

    expect(byId.get("c1")).toMatchObject({ segment: "current-fy-overdue", overdueDays: 12, actionable: true, priority: "P2" })
    expect(byId.get("c2")).toMatchObject({ segment: "reactivation", actionable: true, priority: "P3" })
    expect(byId.get("c3")).toMatchObject({ segment: "repeat-dev", subCategory: "one-time", isRepeatDue: true, actionable: true, priority: "P4" })
    expect(byId.get("c4")).toMatchObject({ segment: "repeat-dev", subCategory: "two-date", isRepeatDue: false, actionable: false })
    expect(byId.get("c5")).toMatchObject({ segment: "new-business", verificationStatus: "unverified", actionable: false, priority: "P5" })
    expect(byId.get("c6")).toMatchObject({ segment: "new-business", verificationStatus: "verified", actionable: true, priority: "P5" })
    expect(byId.get("c7")).toMatchObject({ segment: "grace-period", overdueDays: 0, actionable: false })
    expect(byId.get("c8")).toMatchObject({ segment: "active", overdueDays: 0, actionable: false })
    // Verify no predicted cycle is fabricated for 1-time / 2-date customers
    expect(byId.get("c3")?.account.activity.cycle).toBeNull()
    expect(byId.get("c4")?.account.activity.cycle).toBeNull()
  })

  it("enforces exact day-7 grace vs day-8 overdue boundary", () => {
    const c = mkCustomer("g", "Boundary Co")
    const invoices = ["2026-11-15", "2026-11-25", "2026-12-05"].map((d, i) => makeInvoice(c, "GB" + i, d, 500, 0))
    // cycle = 10, expected = 2026-12-15, graceEnd = 2026-12-22
    const day7State = mkState({ customers: [c], invoices, coverage: { invoice: "2026-12-22", items: "2026-12-22" } })
    const day7 = buildFollowUpV2Records(day7State, customerOverview(day7State, "2026-12-22"), "2026-12-22")[0]
    expect(day7).toMatchObject({ segment: "grace-period", overdueDays: 0, actionable: false })

    const day8State = mkState({ customers: [c], invoices, coverage: { invoice: "2026-12-23", items: "2026-12-23" } })
    const day8 = buildFollowUpV2Records(day8State, customerOverview(day8State, "2026-12-23"), "2026-12-23")[0]
    expect(day8).toMatchObject({ segment: "current-fy-overdue", overdueDays: 1, actionable: true })
  })

  it("skips Sundays for Asia/Kolkata working-day scheduling and covers all 18 outcomes", () => {
    // 2026-12-19 is Saturday; +1 working day (Mon–Sat) MUST land on Monday 2026-12-21
    expect(addWorkingDays("2026-12-19", 1, [1, 2, 3, 4, 5, 6])).toBe("2026-12-21")
    expect(addWorkingDays("2026-12-19", 2, [1, 2, 3, 4, 5, 6])).toBe("2026-12-22")
    expect(FOLLOW_UP_OUTCOMES).toHaveLength(18)

    expect(computeSuggestedFollowUp("No Response", "2026-12-19")).toMatchObject({ nextDate: "2026-12-22", status: "Scheduled" })
    expect(computeSuggestedFollowUp("Customer Busy", "2026-12-19")).toMatchObject({ nextDate: "2026-12-21", status: "Scheduled" })
    expect(computeSuggestedFollowUp("Quotation Sent", "2026-12-19")).toMatchObject({ nextDate: "2026-12-23", status: "Scheduled" })
    expect(computeSuggestedFollowUp("No Current Requirement", "2026-12-19")).toMatchObject({ nextDate: "2027-01-18", status: "Scheduled" })
    expect(computeSuggestedFollowUp("Not Interested", "2026-12-19")).toMatchObject({ suspendUntil: "2027-03-19", status: "Completed" })
    expect(computeSuggestedFollowUp("Business Closed", "2026-12-19")).toMatchObject({ disableAuto: true, verificationStatus: "business_closed" })
    expect(computeSuggestedFollowUp("Do Not Contact", "2026-12-19")).toMatchObject({ disableAuto: true, verificationStatus: "do_not_contact" })
    for (const outcome of FOLLOW_UP_OUTCOMES) {
      expect(typeof mapOutcomeToLegacyResponse(outcome)).toBe("string")
    }
  })

  it("assigns P1 priority to overdue callbacks, complaints, and respects manual Owner override", () => {
    const cCb = mkCustomer("cb", "Overdue CB")
    const cComp = mkCustomer("comp", "Complaint Co")
    const cOv = mkCustomer("ov", "Override Co")
    const state = mkState({
      customers: [cCb, cComp, cOv],
      followUps: [
        {
          id: "e1", customerId: "cb", purchaseDate: null, followUpBy: "Sowmiya",
          communicationMethod: "Phone Call", contactDate: "2026-12-10", response: "Awaiting response",
          outcome: "Call Back Later", remarks: "", nextDate: "2026-12-15", status: "Scheduled",
        },
        {
          id: "e2", customerId: "comp", purchaseDate: null, followUpBy: "Divya",
          communicationMethod: "WhatsApp", contactDate: "2026-12-18", response: "Complaint",
          outcome: "Complaint Received", remarks: "Damaged item", nextDate: "", status: "Contacted",
        },
      ],
      customerMeta: {
        ov: {
          customerId: "ov", assignedTo: null, priorityOverride: "P1",
          verificationStatus: "verified", verificationNotes: "", prospectReason: "New business enquiry",
          contactSuspendedUntil: null, autoFollowupDisabled: false,
        },
      },
    })
    const byId = new Map(buildFollowUpV2Records(state, customerOverview(state, TODAY), TODAY).map(r => [r.customerId, r]))
    expect(byId.get("cb")).toMatchObject({ priority: "P1", callbackTiming: "overdue", prioritySource: "auto" })
    expect(byId.get("comp")).toMatchObject({ priority: "P1", tab: "complaint", openComplaint: true })
    expect(byId.get("ov")).toMatchObject({ priority: "P1", prioritySource: "override" })
  })

  it("auto-allocates respecting bucket quotas while never hiding existing owners", () => {
    const customers = Array.from({ length: 12 }, (_, i) => mkCustomer("u" + i, "Cust " + i))
    const invoices = customers.flatMap(c => [
      makeInvoice(c, c.id + "-1", "2026-10-01", 1000, 0),
      makeInvoice(c, c.id + "-2", "2026-10-15", 1000, 0),
      makeInvoice(c, c.id + "-3", "2026-10-30", 1000, 0),
    ])
    const state = mkState({
      customers,
      invoices,
      customerMeta: {
        u0: {
          customerId: "u0", assignedTo: "Sowmiya", priorityOverride: null,
          verificationStatus: "unverified", verificationNotes: "", prospectReason: null,
          contactSuspendedUntil: null, autoFollowupDisabled: false,
        },
      },
    })
    const records = buildFollowUpV2Records(state, customerOverview(state, TODAY), TODAY)
    const plan = computeAutoAllocationPlan(records, ["Sowmiya", "Divya"], { ...DEFAULT_V2_CONFIG, dailyTarget: 4, allocationRecurring: 2 })
    // u0 is already assigned -> must not be reassigned
    expect(plan.find(p => p.customerId === "u0")).toBeUndefined()
    // Cap = 2 recurring per person; Sowmiya already has 1 -> gets at most 1 more; Divya gets 2
    expect(plan.filter(p => p.assignedTo === "Sowmiya")).toHaveLength(1)
    expect(plan.filter(p => p.assignedTo === "Divya")).toHaveLength(2)
  })

  it("attributes marketing revenue strictly to invoices on/after qualifying follow-ups within 60 days", () => {
    const c1 = mkCustomer("r1", "Converted Co")
    const c2 = mkCustomer("r2", "Pre-existing Only Co")
    const events: FollowUpEvent[] = [
      {
        id: "ev1", customerId: "r1", purchaseDate: "2025-12-01", followUpBy: "Sowmiya",
        communicationMethod: "Phone Call", contactDate: "2026-12-01", response: "Order expected",
        outcome: "Order Confirmed", remarks: "", nextDate: "", status: "Completed",
      },
      {
        id: "ev2", customerId: "r2", purchaseDate: "2026-11-15", followUpBy: "Divya",
        communicationMethod: "Phone Call", contactDate: "2026-12-05", response: "No response",
        outcome: "No Response", remarks: "", nextDate: "", status: "Contacted",
      },
    ]
    const state = mkState({
      customers: [c1, c2],
      invoices: [
        makeInvoice(c1, "INV-OLD", "2025-12-01", 5000, 0),
        makeInvoice(c1, "INV-NEW", "2026-12-10", 2500, 0),
        makeInvoice(c2, "INV-BEFORE", "2026-11-15", 9000, 0),
      ],
      followUps: events,
    })
    const records = buildFollowUpV2Records(state, customerOverview(state, TODAY), TODAY)
    const perf = computeMarketingPerformance(state, records, "2026-12-01", "2026-12-19", TODAY, ["Sowmiya", "Divya"])
    expect(perf.totalAttempts).toBe(2)
    expect(perf.ordersConfirmed).toBe(1)
    expect(perf.customersReactivated).toBe(1)
    expect(perf.verifiedRevenuePaise).toBeGreaterThan(0)
    // Pre-existing invoice BEFORE follow-up MUST NOT be attributed
    expect(perf.byMarketer.find(m => m.person === "Divya")?.verifiedRevenuePaise).toBe(0)
    expect(perf.byMarketer.find(m => m.person === "Sowmiya")?.verifiedRevenuePaise).toBe(perf.verifiedRevenuePaise)
  })

  it("classifies last-purchase buckets accurately and excludes 0–30 days and missing invoices", () => {
    const asOf = "2026-12-29"
    expect(LAST_PURCHASE_BUCKETS.map(b => b.key)).toEqual(["1-2m", "2-3m", "3-4m", "4-6m", "6-12m", "12m+"])
    expect(lastPurchaseBucket(null, asOf)).toBeNull()
    expect(lastPurchaseBucket("2026-12-29", asOf)).toBeNull() // 0d
    expect(lastPurchaseBucket("2026-11-29", asOf)).toBeNull() // 30d excluded
    expect(lastPurchaseBucket("2026-11-28", asOf)).toBe("1-2m") // 31d
    expect(lastPurchaseBucket("2026-10-30", asOf)).toBe("1-2m") // 60d
    expect(lastPurchaseBucket("2026-10-29", asOf)).toBe("2-3m") // 61d
    expect(lastPurchaseBucket("2026-09-30", asOf)).toBe("2-3m") // 90d
    expect(lastPurchaseBucket("2026-09-29", asOf)).toBe("3-4m") // 91d
    expect(lastPurchaseBucket("2026-08-31", asOf)).toBe("3-4m") // 120d
    expect(lastPurchaseBucket("2026-08-30", asOf)).toBe("4-6m") // 121d
    expect(lastPurchaseBucket("2026-07-02", asOf)).toBe("4-6m") // 180d
    expect(lastPurchaseBucket("2026-07-01", asOf)).toBe("6-12m") // 181d
    expect(lastPurchaseBucket("2025-12-29", asOf)).toBe("6-12m") // 365d
    expect(lastPurchaseBucket("2025-12-28", asOf)).toBe("12m+") // 366d
    expect(effectiveCoverageDate("2026-12-29", "2027-01-02")).toBe("2026-12-29")
    expect(effectiveCoverageDate("", "2027-01-02")).toBe("2027-01-02")
  })
})
