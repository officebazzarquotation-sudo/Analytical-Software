import { afterEach, describe, expect, it, vi } from "vitest"
import { createDemoState, makeInvoice } from "../../src/data/demo/seed"
import { calculateActivity, customerGroup } from "../../src/domain/customer-activity/activity"
import { businessToday, DEMO_TODAY, financialYear, periodBounds, subtractMonths } from "../../src/domain/dates"
import { calculateAmounts, inr } from "../../src/domain/financial/invoices"
import { followUpSchema } from "../../src/domain/follow-ups/follow-ups"

const customer = createDemoState().customers[0]
const base = makeInvoice(customer, "DEMO-TEST", "2026-09-01", 100_000, 0)
const source = base.source

describe("invoice amounts", () => {
  it.each([
    { description: "split state and central GST", taxes: [9000, 9000, null], gross: 100_000, gst: 18_000, net: 118_009 },
    { description: "integrated GST only", taxes: [null, null, 12_000], gross: 100_000, gst: 12_000, net: 112_003 },
    { description: "blank GST values", taxes: [null, null, null], gross: 103_003, gst: 0, net: 103_003 },
    { description: "explicit zero GST values", taxes: [0, 0, 0], gross: 103_003, gst: 0, net: 103_003 },
  ])("calculates $description from source values in paise", ({ taxes, gross, gst, net }) => {
    const copy = {
      ...source, billAmount: net, cessAmount: 255,
      stateTaxAmount: taxes[0], centralTaxAmount: taxes[1], integratedTaxAmount: taxes[2],
    }
    expect(calculateAmounts(copy)).toEqual({ gross, gst, net })
    expect(copy.gstAssessableAmount).toBe(100_000)
    expect(copy.cessAmount).toBe(255)
  })

  it("displays two decimal places and Indian digit grouping", () => {
    expect(inr(123_456_750)).toBe("₹12,34,567.50")
  })
})

describe("reporting dates", () => {
  afterEach(() => vi.useRealTimers())

  it("starts the financial year on April 1 and ends on March 31", () => {
    expect(financialYear("2026-03-31")).toBe(2025)
    expect(financialYear("2026-04-01")).toBe(2026)
    expect(periodBounds({ year: 2026, month: "", from: "", to: "" })).toEqual({ from: "2026-04-01", to: "2027-03-31" })
    expect(periodBounds({ year: 2023, month: "2024-02", from: "", to: "" }).to).toBe("2024-02-29")
    expect(subtractMonths("2026-03-31", 1)).toBe("2026-02-28")
  })

  it("uses the Kolkata calendar day across midnight", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-07T18:29:59Z"))
    expect(businessToday()).toBe("2026-12-07")
    vi.setSystemTime(new Date("2026-12-07T18:30:00Z"))
    expect(businessToday()).toBe("2026-12-08")
  })
})

describe("customer activity", () => {
  function activity(dates: string[], today = DEMO_TODAY, coverage = today) {
    return calculateActivity(dates.map((date, index) => makeInvoice(customer, "TEST-" + index, date, 100_000, index)), today, coverage)
  }

  it("uses the rounded median of distinct intervals and ignores future invoices", () => {
    const result = activity(["2026-10-01", "2026-08-30", "2026-09-01", "2026-09-01", "2027-01-01"])
    expect(result).toMatchObject({
      cycle: 16, last: "2026-10-01", expected: "2026-10-17",
      graceDays: 7, graceEnd: "2026-10-24", since: 67, overdue: 44, inGracePeriod: false, status: "Lapsed",
    })
  })

  it("reports insufficient evidence from fewer than three distinct dates or missing coverage", () => {
    expect(activity(["2026-09-01", "2026-09-01", "2026-10-01"])).toMatchObject({
      cycle: null, expected: null, graceDays: 7, graceEnd: null, overdue: 0, status: "Insufficient data",
    })
    expect(activity(["2026-09-01", "2026-09-15", "2026-09-30"], DEMO_TODAY, "")).toMatchObject({
      cycle: null, expected: null, graceDays: 7, graceEnd: null, since: null, overdue: 0, status: "Insufficient data",
    })
  })

  it("applies the fixed 7-day grace period before marking customers overdue or lapsed", () => {
    const dates = ["2026-11-16", "2026-11-23", "2026-11-30"]
    expect(activity(dates, "2026-12-06")).toMatchObject({
      cycle: 7, expected: "2026-12-07", graceDays: 7, graceEnd: "2026-12-14",
      approaching: true, inGracePeriod: false, overdue: 0, status: "Active",
    })
    expect(activity(dates)).toMatchObject({
      cycle: 7, expected: "2026-12-07", graceDays: 7, graceEnd: "2026-12-14",
      approaching: true, inGracePeriod: false, overdue: 0, status: "Active",
    })
    for (let day = 1; day <= 7; day++) {
      const asOf = "2026-12-" + String(7 + day).padStart(2, "0")
      expect(activity(dates, asOf)).toMatchObject({
        expected: "2026-12-07", graceEnd: "2026-12-14",
        inGracePeriod: true, approaching: false, overdue: 0, status: "Active",
      })
    }
    expect(activity(dates, "2026-12-15")).toMatchObject({
      expected: "2026-12-07", graceEnd: "2026-12-14",
      inGracePeriod: false, overdue: 1, status: "Inactive",
    })
    expect(activity(dates, "2026-12-22")).toMatchObject({ overdue: 8, status: "Lapsed" })
  })

  it("handles month-end, leap-year and financial-year transitions in grace calculations", () => {
    const nonLeap = activity(["2025-12-27", "2026-01-26", "2026-02-25"], "2026-04-04")
    expect(nonLeap).toMatchObject({
      cycle: 30, expected: "2026-03-27", graceEnd: "2026-04-03", overdue: 1, status: "Inactive",
    })
    expect(activity(["2025-12-27", "2026-01-26", "2026-02-25"], "2026-04-03")).toMatchObject({
      expected: "2026-03-27", graceEnd: "2026-04-03", inGracePeriod: true, overdue: 0, status: "Active",
    })
    const leap = activity(["2023-12-24", "2024-01-08", "2024-01-23"], "2024-02-15")
    expect(leap).toMatchObject({
      cycle: 15, expected: "2024-02-07", graceEnd: "2024-02-14", overdue: 1, status: "Inactive",
    })
    const feb29 = activity(["2024-01-01", "2024-01-31", "2024-02-25"], "2024-03-01")
    expect(feb29).toMatchObject({
      cycle: 28, expected: "2024-03-24", graceEnd: "2024-03-31", overdue: 0, status: "Active",
    })
  })

  it("recalculates cycle and expected date when a purchase occurs during or after grace", () => {
    const duringGrace = activity(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-10"], "2026-12-14")
    expect(duringGrace).toMatchObject({
      last: "2026-12-10", cycle: 7, expected: "2026-12-17", graceEnd: "2026-12-24",
      overdue: 0, inGracePeriod: false, status: "Active",
    })
    const afterGrace = activity(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-16"], "2026-12-16")
    expect(afterGrace).toMatchObject({
      last: "2026-12-16", cycle: 7, expected: "2026-12-23", graceEnd: "2026-12-30",
      overdue: 0, inGracePeriod: false, status: "Active",
    })
  })

  it("uses confirmed coverage instead of today when coverage is incomplete", () => {
    const dates = ["2026-11-16", "2026-11-23", "2026-11-30"]
    expect(activity(dates, "2026-12-20", "2026-12-14")).toMatchObject({
      expected: "2026-12-07", graceEnd: "2026-12-14", overdue: 0, inGracePeriod: true, status: "Active",
    })
    expect(activity(dates, "2026-12-20", "2026-12-15")).toMatchObject({
      expected: "2026-12-07", graceEnd: "2026-12-14", overdue: 1, inGracePeriod: false, status: "Inactive",
    })
  })

  it("assigns groups using the first letter after numeric prefixes and punctuation", () => {
    expect(["  alder", "Jan", "Rook", "Zed", "7 Stars", "365 Elmvale Supplies", "3A Alderwick Tools", "12 - Zenith", "123 -"].map(customerGroup))
      .toEqual(["A–D", "E–J", "K–R", "S–Z", "S–Z", "E–J", "A–D", "S–Z", "Other"])
  })
})

it("validates callback dates and schedules", () => {
  const schema = followUpSchema(DEMO_TODAY)
  const pending = { followUpBy: "Sowmiya", communicationMethod: "Phone Call", status: "Contacted", response: "Other", remarks: "", contactDate: DEMO_TODAY, nextDate: "" }
  expect(schema.safeParse(pending).success).toBe(true)
  expect(schema.safeParse({ ...pending, status: "Scheduled" }).success).toBe(false)
  expect(schema.safeParse({ ...pending, nextDate: "2026-12-06" }).success).toBe(false)
  expect(schema.safeParse({ ...pending, contactDate: "2026-12-08" }).success).toBe(false)
})
