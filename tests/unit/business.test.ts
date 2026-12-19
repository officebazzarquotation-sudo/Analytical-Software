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
  function activity(dates: string[], today = DEMO_TODAY) {
    return calculateActivity(dates.map((date, index) => makeInvoice(customer, "TEST-" + index, date, 100_000, index)), today)
  }

  it("uses the rounded median of distinct intervals and ignores future invoices", () => {
    const result = activity(["2026-10-01", "2026-08-30", "2026-09-01", "2026-09-01", "2027-01-01"])
    expect(result).toMatchObject({ cycle: 16, last: "2026-10-01", expected: "2026-10-17", since: 67, overdue: 51, status: "Lapsed" })
  })

  it("reports insufficient evidence from fewer than three distinct dates", () => {
    expect(activity(["2026-09-01", "2026-09-01", "2026-10-01"])).toMatchObject({ cycle: null, expected: null, overdue: 0, status: "Insufficient data" })
  })

  it("treats the expected date as active, then detects overdue and lapsed customers", () => {
    const dates = ["2026-11-16", "2026-11-23", "2026-11-30"]
    expect(activity(dates)).toMatchObject({ cycle: 7, approaching: true, overdue: 0, status: "Active" })
    expect(activity(dates, "2026-12-08")).toMatchObject({ overdue: 1, status: "Inactive" })
    expect(activity(dates, "2026-12-15")).toMatchObject({ overdue: 8, status: "Lapsed" })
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
