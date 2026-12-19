import { expect, it } from "vitest"
import { createDemoState, makeInvoice } from "../../src/data/demo/seed"
import { defaultPeriod, DEMO_TODAY } from "../../src/domain/dates"
import { compareReportAmounts, monthlyComparisonRange, salesAnalysis } from "../../src/services/sales-analysis"
import { csvText } from "../../src/utils/csv"

const filters = { customer: "", group: "", reference: "", amount: "gross", monthlyComparison: "none", compareCustomers: false } as const

it("reconciles monthly, group and customer totals using distinct invoices and dates", () => {
  const state = createDemoState()
  const [first, second] = state.customers
  const a = makeInvoice(first, "A", "2026-04-01", 1000, 0)
  const b = makeInvoice(first, "B", "2026-05-10", 2000, 1)
  const c = makeInvoice(second, "C", "2026-05-10", 3000, 2)
  state.invoices = [a, a, b, c, makeInvoice(first, "D", "2026-03-31", 4000, 2)]
  const period = defaultPeriod(2026)
  const report = salesAnalysis(state, period, DEMO_TODAY, filters)
  expect(report.totals).toEqual({ gross: 6000, gst: 420, net: 6420, customerCount: 2, invoiceCount: 3 })
  expect(report.months.map(row => row.gross).slice(0, 2)).toEqual([1000, 5000])
  expect(report.months.reduce((total, row) => total + row.customerCount, 0)).toBe(3)
  expect(report.accounts.find(row => row.id === first.id)?.amounts.slice(0, 2).map(row => row.gross)).toEqual([1000, 2000])
  expect(report.groups.reduce((total, row) => total + row.gross, 0)).toBe(report.totals.gross)
  expect(report.matrix.reduce((total, row) => total + row.amounts[1].gross, 0)).toBe(5000)
  const query = salesAnalysis(state, { ...period, from: "2026-05-05", to: "2026-05-10" }, DEMO_TODAY, { ...filters, reference: "po-b" })
  expect(query.invoices.map(row => row.source.billNo)).toEqual(["B"])
})

it("aligns complete and restricted months and handles zero or incomplete baselines", () => {
  const state = createDemoState()
  const first = state.customers[0]
  state.invoices = [
    makeInvoice(first, "April", "2026-04-05", 2000, 0),
    makeInvoice(first, "May", "2026-05-05", 3000, 0),
    makeInvoice(first, "July", "2026-07-05", 3000, 0),
    makeInvoice(first, "December", "2026-12-01", 1000, 0),
  ]
  const report = salesAnalysis(state, defaultPeriod(2026), DEMO_TODAY, { ...filters, monthlyComparison: "month" })
  expect(report.months[1].comparison).toMatchObject({ current: 3000, previous: 2000, difference: 1000, percentage: 50 })
  expect(report.months[3].comparison).toMatchObject({ previous: 0, percentage: null, note: "New sales" })
  expect(report.months[8]).toMatchObject({ coverage: "Partial", comparison: { current: 1000, difference: null } })
  expect(report.months[9].coverage).toBe("Future")
  expect(monthlyComparisonRange("2026-03", { from: "2026-03-28", to: "2026-03-31" }, "month")).toBeNull()
  expect(compareReportAmounts(3, -2)).toMatchObject({ difference: 5, percentage: null, note: "Prior amount is negative" })
})

it("compares matching previous-year slices only when both are covered", () => {
  const state = createDemoState()
  const first = state.customers[0]
  state.coverage.invoice = "2026-12-31"
  state.invoices = [
    makeInvoice(first, "Prior", "2025-12-10", 1000, 0),
    makeInvoice(first, "Current", "2026-12-11", 2000, 0),
  ]
  const settings = { ...filters, amount: "gst", monthlyComparison: "year", compareCustomers: true } as const
  const partial = { ...defaultPeriod(2026), from: "2026-12-10", to: "2026-12-12" }
  const report = salesAnalysis(state, partial, "2026-12-31", settings)
  expect(report.accounts[0].comparison).toMatchObject({ current: 360, previous: 180, percentage: 100 })
  expect(report.months[0].comparison).toMatchObject({ current: 360, previous: 180, difference: 180, percentage: 100 })
  const unavailable = salesAnalysis(state, { ...defaultPeriod(2026), month: "2026-12" }, "2026-12-31", settings)
  expect(unavailable.months[0].comparison).toMatchObject({ previous: null, percentage: null, note: "Prior interval lacks complete coverage" })
})

it("neutralises formula-looking text while preserving numeric negatives", () => {
  expect(csvText([[" =2+2", "+SUM(A1)", "@A1", "-1", "\n=1", -2, 12.5]])).toBe(
    "\"' =2+2\",\"'+SUM(A1)\",\"'@A1\",\"'-1\",\"'\n=1\",\"-2\",\"12.5\"")
})
