import { expect, it } from "vitest"
import { createDemoState, makeInvoice } from "../../src/data/demo/seed"
import { defaultPeriod, DEMO_TODAY } from "../../src/domain/dates"
import { buildFollowUpV2Records } from "../../src/domain/follow-ups/v2"
import { dashboardSummary } from "../../src/services/dashboard"
import { customerOverview } from "../../src/services/selectors"

it("counts distinct records and keeps company and product values separate", () => {
  const state = createDemoState()
  const [first, second] = state.customers
  const a = makeInvoice(first, "A", "2026-05-01", 1000, 0)
  const b = makeInvoice(first, "B", "2026-05-02", 2000, 1)
  const c = makeInvoice(second, "C", "2026-06-01", 3000, 2)
  state.invoices = [a, a, b, c]
  const source = { batch: "test", row: 1, billNoA: "A", billNoC: "A", ri: "" }
  state.invoiceItems = [
    { id: "1", invoiceBillNo: "A", productId: "paper", quantity: 1, ratePaise: 900, amountPaise: 900, source },
    { id: "2", invoiceBillNo: "B", productId: "paper", quantity: 1, ratePaise: 500, amountPaise: 500, source },
    { id: "3", invoiceBillNo: "B", productId: "cleaner", quantity: 2.5, ratePaise: 100, amountPaise: 250, source },
    { id: "4", invoiceBillNo: "UNKNOWN", productId: "tea", quantity: 1, ratePaise: 100, amountPaise: 100, source },
  ]
  const overview = customerOverview(state, DEMO_TODAY)
  const period = defaultPeriod(2026)
  const summary = dashboardSummary(state, overview, period, DEMO_TODAY)
  expect(summary.totals).toEqual({ gross: 6000, gst: 420, net: 6420, invoiceCount: 3, customerCount: 2 })
  expect(summary.productsSold).toBe(2)
  expect(summary.missingItems).toBe(1)
  expect(summary.groups.reduce((sum, group) => sum + group.gross, 0)).toBe(6000)
  expect(summary.categories.map(row => row.value)).toEqual([1400, 250])
  expect(summary.categories.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1)
  const may = dashboardSummary(state, overview, { ...period, month: "2026-05" }, DEMO_TODAY)
  expect(may.totals).toMatchObject({ invoiceCount: 2, customerCount: 1, gross: 3000 })
  const range = dashboardSummary(state, overview, { ...period, from: "2026-05-02", to: "2026-05-02" }, DEMO_TODAY)
  expect(range.totals).toMatchObject({ invoiceCount: 1, gross: 2000 })
  expect(range.activity).toEqual(summary.activity)
  expect(range.followUps).toEqual(summary.followUps)
  expect(dashboardSummary(state, overview, defaultPeriod(2025), DEMO_TODAY).totals.invoiceCount).toBe(0)
})

it("distinguishes confirmed zero, incomplete and future months", () => {
  const state = createDemoState()
  const summary = dashboardSummary(state, [], defaultPeriod(2026), DEMO_TODAY)
  expect(summary.months.map(month => month.key)).toEqual([
    "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09",
    "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03",
  ])
  expect(summary.months[8]).toMatchObject({ coverageNote: "Partial data" })
  expect(summary.months[9]).toMatchObject({ gross: null, coverageNote: "Unavailable" })
  const zero = dashboardSummary({ ...state, invoices: [] }, [], defaultPeriod(2026), DEMO_TODAY)
  expect(zero.months[0]).toMatchObject({ gross: 0, gst: 0, net: 0 })
  expect(zero.months[8].gross).toBeNull()
})

it("aligns Dashboard Follow-up Overview counts with Follow-up V2 records", () => {
  const state = createDemoState()
  const [oneTime] = state.customers
  state.invoices = [makeInvoice(oneTime, "ONCE-1", "2026-09-01", 5000, 0)]
  const overview = customerOverview(state, DEMO_TODAY)
  const summary = dashboardSummary(state, overview, defaultPeriod(2026), DEMO_TODAY)
  const expected = buildFollowUpV2Records(state, overview, DEMO_TODAY, { includeFinancialWeight: true })
    .filter(r => r.actionable && r.tab === "to-contact")
  expect(summary.followUps["to-contact"].map(r => r.customerId).sort()).toEqual(expected.map(r => r.customerId).sort())
  expect(expected.some(r => r.customerId === oneTime.id)).toBe(true)
})

it("sorts follow-up dates latest first (November before October)", () => {
  const state = createDemoState()
  const [octCustomer, novCustomer] = state.customers
  state.invoices = [
    makeInvoice(octCustomer, "OCT-1", "2026-10-01", 5000, 0),
    makeInvoice(novCustomer, "NOV-1", "2026-11-01", 5000, 1),
  ]
  const overview = customerOverview(state, DEMO_TODAY)
  const summary = dashboardSummary(state, overview, defaultPeriod(2026), DEMO_TODAY)
  const ids = summary.followUps["to-contact"].map(r => r.customerId)
  expect(ids.indexOf(novCustomer.id)).toBeGreaterThanOrEqual(0)
  expect(ids.indexOf(octCustomer.id)).toBeGreaterThanOrEqual(0)
  expect(ids.indexOf(novCustomer.id)).toBeLessThan(ids.indexOf(octCustomer.id))
})
