import { expect, it } from "vitest"
import { createDemoState } from "../../src/data/demo/seed"
import { defaultPeriod, DEMO_TODAY, periodBounds } from "../../src/domain/dates"
import { categoryMonths, itemCoverage, productComparisonRange, productMonths, productReport } from "../../src/services/product-report"
import { productFilters, productTransactions } from "../../src/services/product-analytics"
import { createLocalRepository, STORAGE_KEY } from "../../src/repositories/mock/local-repository"
import { customerOverview } from "../../src/services/selectors"

it("counts filtered verified products, customers and purchase dates independently", () => {
  const state = createDemoState()
  const invoices = state.invoices.filter(row => row.customerId === "ob-1" && row.source.billDate.startsWith("2026-10")).slice(0, 2)
  expect(invoices).toHaveLength(2)
  const sourceItem = state.invoiceItems[0]
  const [first, second] = invoices.map(row => row.source.billNo)
  const line = (id: string, invoiceBillNo: string, productId: string, quantity: number, amountPaise: number) =>
    ({ ...sourceItem, id, invoiceBillNo, productId, quantity, amountPaise })
  const a = line("a", first, "cleaner", 5.25, 20001)
  const records = [a, a, line("b", first, "cleaner", 1.5, 1234), line("c", second, "cleaner", 4.75, 12345),
    line("d", first, "towels", 2, 999), line("e", first, "sign", 1, 123), line("unknown", "bad", "sign", 1, 999)]
  const rows = productTransactions({ ...state, invoices, invoiceItems: records })
  const period = { ...defaultPeriod(2026), month: "2026-10" }
  const coverage = itemCoverage({ ...state, invoices }, rows, DEMO_TODAY)
  const report = productReport(rows, period, DEMO_TODAY, coverage.check, "none", DEMO_TODAY)
  expect(report.totals).toMatchObject({ products: 3, categories: 2, customers: 1, occasions: 2, value: 34702 })
  expect(report.products.find(row => row.product.id === "cleaner")).toMatchObject({ customers: 1, occasions: 2, repeat: true, quantity: 11.5 })
  expect(report.products.find(row => row.product.id === "sign")?.quantity).toBeNull()
  expect(report.categories.find(row => row.category.id === "cleaning")).toMatchObject({ customers: 1, products: 2, occasions: 2, value: 34579 })
  const filtered = productFilters(rows, "cleaning", "floor", "asterfen")
  expect(filtered.map(row => row.item.id)).toEqual(["a", "b", "c"])
  expect(productReport(rows, defaultPeriod(2025), DEMO_TODAY, coverage.check, "none", DEMO_TODAY).current).toEqual([])
  expect(productReport(rows, { ...defaultPeriod(2026), from: rows[0].date, to: rows[0].date }, DEMO_TODAY, coverage.check, "none", DEMO_TODAY)
    .totals.occasions).toBe(1)
})

it("aligns comparison periods, distinguishes complete zero from missing data and retains recorded partial figures", () => {
  const state = createDemoState()
  const full = productTransactions(state)
  const rows = productFilters(full, "cleaning", "floor", "")
  const period = { ...defaultPeriod(2026), month: "2026-10" }
  const coverage = itemCoverage(state, full, DEMO_TODAY)
  const current = rows.filter(row => row.date.startsWith("2026-10"))
  const prior = rows.filter(row => row.date.startsWith("2026-09"))
  expect(current.length).toBeGreaterThan(0)
  expect(prior.length).toBeGreaterThan(0)
  const sum = (entries: typeof rows) => entries.reduce((value, row) => value + row.item.amountPaise, 0)
  const report = productReport(rows, period, DEMO_TODAY, coverage.check, "previous", DEMO_TODAY)
  expect(report.products[0].comparison).toMatchObject({ current: sum(current), previous: sum(prior), difference: sum(current) - sum(prior) })
  expect(report.categories[0].comparison.percentage).toBeCloseTo((sum(current) - sum(prior)) / sum(prior) * 100)
  expect(productReport(current, period, DEMO_TODAY, coverage.check, "previous", DEMO_TODAY).products[0].comparison)
    .toMatchObject({ previous: 0, difference: sum(current), percentage: null, note: "New sales" })
  expect(productReport(rows, period, DEMO_TODAY, coverage.check, "year", DEMO_TODAY).products[0].comparison)
    .toMatchObject({ previous: null, difference: null, percentage: null })
  const leap = { ...defaultPeriod(2023), from: "2024-02-01", to: "2024-02-29" }
  expect(productComparisonRange(leap, periodBounds(leap), "year")).toEqual({ from: "2023-02-01", to: "2023-02-28" })
  const slice = { ...defaultPeriod(2026), from: "2026-10-05", to: "2026-10-07" }
  expect(productComparisonRange(slice, periodBounds(slice), "previous")).toEqual({ from: "2026-10-02", to: "2026-10-04" })
  const missingBill = current[0].item.invoiceBillNo
  const remaining = full.filter(row => row.item.invoiceBillNo !== missingBill)
  const partial = itemCoverage(state, remaining, DEMO_TODAY)
  expect(productReport(rows.filter(row => row.item.invoiceBillNo !== missingBill), period, DEMO_TODAY, partial.check, "previous", DEMO_TODAY))
    .toMatchObject({ status: "Partial", products: [{ comparison: { difference: null, percentage: null } }] })
  expect(productMonths([], { from: "2026-10-01", to: "2026-10-31" }, coverage.check)[0].value).toBe(0)
  expect(productMonths([], { from: "2026-10-01", to: "2026-10-31" }, partial.check)[0].value).toBeNull()
})

it("builds monthly category sales trend series sorted by total value with coverage-aware nulls", () => {
  const state = createDemoState()
  const full = productTransactions(state)
  const coverage = itemCoverage(state, full, DEMO_TODAY)
  const trend = categoryMonths(full, { from: "2026-09-01", to: "2026-11-30" }, coverage.check)
  expect(trend.data).toHaveLength(3)
  expect(trend.categories.length).toBeGreaterThan(0)
  for (let i = 1; i < trend.categories.length; i++) {
    expect(trend.categories[i - 1].total).toBeGreaterThanOrEqual(trend.categories[i].total)
  }
  const top = trend.categories[0]
  const octExpected = full
    .filter(row => row.category.id === top.id && row.date.startsWith("2026-10"))
    .reduce((sum, row) => sum + row.item.amountPaise, 0)
  expect(trend.data[1][top.id]).toBe(octExpected)
  const futureTrend = categoryMonths(full, { from: "2027-01-01", to: "2027-02-28" }, coverage.check)
  expect(futureTrend.data[0][top.id]).toBeNull()
})

it("changes category and purchasing nature separately while preserving linked purchases and saved data", async () => {
  const initial = createDemoState()
  const memory = new Map([[STORAGE_KEY, JSON.stringify(initial)]])
  const repo = createLocalRepository({
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value) },
  }, () => DEMO_TODAY)
  const links = productTransactions(initial).filter(row => row.product.id === "paper").map(row => row.item)
  const reclassified = await repo.saveProduct("paper", "unclassified", "Recurring Consumable")
  expect(productTransactions(reclassified).filter(row => row.product.id === "paper").every(row => row.category.id === "unclassified")).toBe(true)
  const result = await repo.saveProduct("paper", "unclassified", "Durable")
  expect(result.products.find(row => row.id === "paper")).toMatchObject({ categoryId: "unclassified", nature: "Durable" })
  expect(productTransactions(result).filter(row => row.product.id === "paper").map(row => row.item)).toEqual(links)
  const account = customerOverview(result, DEMO_TODAY).find(row => row.customer.id === "ob-1")!
  expect(account.purchase).toEqual(expect.arrayContaining([
    expect.objectContaining({ scope: "Product", id: "paper", cycle: null, overdue: false }),
    expect.objectContaining({ scope: "Category", id: "unclassified" }),
  ]))
  expect(account.followUp.reasons.some(row => row.id.startsWith("Product:paper:") && row.detail.includes("usual purchase window"))).toBe(false)
  expect(await repo.load()).toEqual({ ...initial, products: result.products })
})
