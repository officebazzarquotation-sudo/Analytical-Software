import { expect, it } from "vitest"
import { createDemoState } from "../../src/data/demo/seed"
import { DEMO_TODAY, defaultPeriod } from "../../src/domain/dates"
import { calculateAmounts } from "../../src/domain/financial/invoices"
import { createLocalRepository, STORAGE_KEY } from "../../src/repositories/mock/local-repository"
import { customerActivityLabel, customerActivityMatches, customerDirectory, customerReportSales } from "../../src/services/customer-report"
import { calculateActivity } from "../../src/domain/customer-activity/activity"
import { customerOverview } from "../../src/services/selectors"

it("counts every account once and combines historical and period filters without changing activity", () => {
  const state = createDemoState()
  const overview = customerOverview(state, DEMO_TODAY)
  expect(["active", "inactive", "lapsed", "insufficient"].flatMap(status =>
    overview.filter(row => customerActivityMatches(row.activity, status)))).toHaveLength(state.customers.length)
  const filters = { search: "aSTer", group: "A–D", status: "active", mobile: "available", months: 0 }
  const period = { ...defaultPeriod(2026), month: "2026-10" }
  const report = customerReportSales(state, period, DEMO_TODAY)
  const source = state.invoices.filter(row => row.customerId === "ob-1" && row.source.billDate.startsWith("2026-10"))
  const rows = customerDirectory(overview, report, DEMO_TODAY, filters)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    customer: { id: "ob-1" }, activity: { status: "Active" }, invoiceCount: source.length,
    gross: source.reduce((sum, invoice) => sum + calculateAmounts(invoice.source).gross, 0),
  })
  expect(customerDirectory(overview, report, DEMO_TODAY, { ...filters, mobile: "missing" })).toEqual([])
  const future = customerReportSales(state, { ...defaultPeriod(2026), month: "2027-02" }, DEMO_TODAY)
  expect(customerDirectory(overview, future, DEMO_TODAY, filters)[0])
    .toMatchObject({ activity: rows[0].activity, invoiceCount: null, gross: null })
})

it("labels customer activity without implying the customer record is missing", () => {
  const noPurchases = calculateActivity([], DEMO_TODAY)
  const onePurchase = calculateActivity([createDemoState().invoices[0]], DEMO_TODAY)
  expect(customerActivityLabel(noPurchases)).toBe("No purchases recorded")
  expect(customerActivityLabel(onePurchase)).toBe("Cycle not established")
})

it("uses exact customer identity, distinct invoices and verified prior-period coverage", () => {
  const state = createDemoState()
  const invoice = state.invoices.find(row => row.customerId === "ob-1" && row.source.billDate.startsWith("2026-10"))!
  const duplicateName = { ...state.customers[1], name: state.customers[0].name }
  const prior = { ...invoice, source: { ...invoice.source, billNo: "TEST-PRIOR", billDate: "2025-10-14" } }
  const others = { ...invoice, customerId: duplicateName.id, source: { ...invoice.source, billNo: "TEST-OTHER" } }
  const data = { ...state, customers: [state.customers[0], duplicateName], invoices: [invoice, invoice, prior, others] }
  const period = { ...defaultPeriod(2026), month: "2026-10" }
  const partial = customerReportSales(data, period, DEMO_TODAY, "gross", "ob-1")
  expect(partial.totals).toMatchObject({ invoiceCount: 1, gross: calculateAmounts(invoice.source).gross })
  expect(partial.accounts[0].comparison).toMatchObject({ previous: null, difference: null, percentage: null })
  const covered = { ...data, invoices: [invoice, { ...prior, source: { ...prior.source, billDate: "2025-12-15" } },
    { ...invoice, source: { ...invoice.source, billDate: "2026-12-03", billNo: "TEST-CURRENT" } }] }
  const slice = { ...defaultPeriod(2026), from: "2026-12-01", to: "2026-12-07" }
  const year = customerReportSales(covered, slice, DEMO_TODAY, "gross", "ob-1")
  expect(year.accounts[0].comparison?.previous).toBeNull()
  const comparable = { ...slice, from: "2026-12-09", to: "2026-12-15" }
  const complete = customerReportSales(covered, comparable, "2026-12-15", "gross", "ob-1")
  expect(complete.accounts[0].comparison).toMatchObject({ current: null, previous: calculateAmounts(prior.source).gross, percentage: null })
  const later = customerReportSales({ ...covered, coverage: { ...covered.coverage, invoice: "2026-12-15" } },
    comparable, "2026-12-15", "gross", "ob-1")
  expect(later.accounts[0].comparison).toMatchObject({ current: 0, difference: -calculateAmounts(prior.source).gross, percentage: -100 })
})

it("updates only the shared mobile list and preserves existing records on reload and stale retries", async () => {
  const base = createDemoState()
  const memory = new Map([[STORAGE_KEY, JSON.stringify(base)]])
  const repo = createLocalRepository({
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value) },
  }, () => DEMO_TODAY)
  const before = base.customers[0].mobileNumbers ?? []
  await repo.saveCustomerMobiles("ob-1", { before, after: ["DEMO-90-A", "DEMO-90-B", "DEMO-90-A"] })
  await expect(repo.saveCustomerMobiles("ob-1", { before, after: [] })).rejects.toThrow(/mobile numbers changed/)
  const stored = await repo.load()
  expect(stored).toEqual({ ...base, customers: base.customers.map(customer =>
    customer.id === "ob-1" ? { ...customer, mobileNumbers: ["DEMO-90-A", "DEMO-90-B"] } : customer) })
  expect(customerOverview(stored, DEMO_TODAY)[0].followUp.customer.mobileNumbers).toEqual(["DEMO-90-A", "DEMO-90-B"])
  await repo.saveCustomerMobiles("ob-1", { before: ["DEMO-90-A", "DEMO-90-B"], after: [] })
  expect((await repo.load()).customers[0].mobileNumbers).toEqual([])
})
