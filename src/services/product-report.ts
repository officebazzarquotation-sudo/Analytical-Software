import { addDays, daysBetween, monthInfo, monthKeys, periodBounds, subtractMonths, type Period } from "../domain/dates"
import { uniqueInvoices } from "../domain/financial/reporting"
import type { Product } from "../domain/products/types"
import type { DemoState } from "../domain/types"
import { groupBy } from "../utils/group-by"
import { categorySummaries, productQuantity, productSummaries, productTotals, type ProductTransaction } from "./product-analytics"
import { compareReportAmounts, monthlyComparisonRange, salesCoverage, recordedAmount } from "./sales-analysis"

type Range = ReturnType<typeof periodBounds>
export type ProductComparison = "none" | "previous" | "year"
type CheckCoverage = ReturnType<typeof itemCoverage>["check"]

function monthRange(key: string): Range {
  const from = key + "-01"
  return { from, to: addDays(subtractMonths(from, -1), -1) }
}

function inside(date: string, range: Range) {
  return date >= range.from && date <= range.to
}

export function itemCoverage(state: DemoState, transactions: ProductTransaction[], today: string, customer = "", customerId?: string) {
  const bills = new Set(transactions.map(row => row.item.invoiceBillNo))
  const name = customer.trim().toLowerCase()
  const customers = new Set(state.customers.filter(row => customerId ? row.id === customerId : row.name.toLowerCase().includes(name)).map(row => row.id))
  const missing = uniqueInvoices(state.invoices).filter(row => row.source.billDate <= today &&
    customers.has(row.customerId) && !bills.has(row.source.billNo))
  const cutoff = state.coverage.items < state.coverage.invoice ? state.coverage.items : state.coverage.invoice
  return {
    missing,
    check(range: Range, lineCount: number) {
      const status = salesCoverage(range, cutoff, today, lineCount, state.coverageStart?.items)
      return status === "Complete" && missing.some(row => inside(row.source.billDate, range)) ? "Partial" as const : status
    },
  }
}

export function productComparisonRange(period: Period, range: Range, mode: Exclude<ProductComparison, "none">): Range | null {
  if (period.month && !period.from && !period.to) {
    return monthlyComparisonRange(period.month, range, mode === "year" ? "year" : "month")
  }
  if (mode === "previous" && (period.from || period.to)) {
    return { from: addDays(range.from, -daysBetween(range.from, range.to) - 1), to: addDays(range.from, -1) }
  }
  const priorFrom = subtractMonths(range.from, 12)
  const priorEndMonth = subtractMonths(range.to.slice(0, 7) + "-01", 12)
  const wholeMonths = range.from.endsWith("-01") && range.to === monthRange(range.to.slice(0, 7)).to
  if (wholeMonths) return { from: priorFrom, to: monthRange(priorEndMonth.slice(0, 7)).to }
  const priorTo = subtractMonths(range.to, 12)
  return priorFrom.slice(5) === range.from.slice(5) && priorTo.slice(5) === range.to.slice(5) &&
    daysBetween(priorFrom, priorTo) === daysBetween(range.from, range.to) ? { from: priorFrom, to: priorTo } : null
}

function overviewRanges(period: Period, range: Range, check: CheckCoverage, cutoff: string) {
  if (period.month || period.from || period.to) return { from: range, prior: productComparisonRange(period, range, "previous") }
  const end = cutoff < range.to ? cutoff : range.to
  const completed = monthKeys(range.from, end).map(monthRange).filter(month => month.to <= end && check(month, 0) === "Complete")
  const latest = completed.at(-1)
  const prior = latest && monthRange(subtractMonths(latest.from, 1).slice(0, 7))
  return { from: latest ?? range, prior: prior && prior.from >= range.from ? prior : null }
}

export function productReport(rows: ProductTransaction[], period: Period, today: string, coverage: CheckCoverage,
  mode: ProductComparison, cutoff: string, useOverviewComparison = false) {
  const range = periodBounds(period)
  const between = (interval: Range) => rows.filter(row => row.date <= today && inside(row.date, interval))
  const current = between(range)
  const status = coverage(range, current.length)
  const comparison = useOverviewComparison ? overviewRanges(period, range, coverage, cutoff)
    : { from: range, prior: mode === "none" ? null : productComparisonRange(period, range, mode) }
  const comparisonRows = comparison.from === range ? current : between(comparison.from)
  const priorRows = comparison.prior ? between(comparison.prior) : []
  const currentStatus = coverage(comparison.from, comparisonRows.length)
  const priorComplete = comparison.prior !== null && coverage(comparison.prior, priorRows.length) === "Complete"
  function compareBy(key: (row: ProductTransaction) => string) {
    const now = groupBy(comparisonRows, key)
    const before = groupBy(priorRows, key)
    return (id: string) => {
      const entries = now.get(id) ?? []
      return compareReportAmounts(recordedAmount(productTotals(entries).value, currentStatus, entries.length),
        priorComplete ? productTotals(before.get(id) ?? []).value : null,
        !comparison.prior ? "No aligned prior period" : currentStatus !== "Complete" ? "Current item coverage is incomplete"
          : !priorComplete ? "Prior item coverage is incomplete" : undefined)
    }
  }
  const productCompare = compareBy(row => row.product.id)
  const categoryCompare = compareBy(row => row.category.id)
  const includePrevious = priorComplete && currentStatus === "Complete" ? priorRows : []
  return {
    range, current, status, comparison,
    totals: productTotals(current),
    products: productSummaries(current, includePrevious).map(row => ({ ...row, comparison: productCompare(row.product.id) })),
    categories: categorySummaries(current, includePrevious).map(row => ({ ...row, comparison: categoryCompare(row.category.id) })),
  }
}

export function productMonths(rows: ProductTransaction[], range: Range, coverage: CheckCoverage, product?: Product) {
  const byMonth = groupBy(rows, row => row.date.slice(0, 7))
  return monthKeys(range.from, range.to).map(key => {
    const entries = byMonth.get(key) ?? []
    const month = monthRange(key)
    const status = coverage({ from: month.from < range.from ? range.from : month.from, to: month.to > range.to ? range.to : month.to }, entries.length)
    const totals = productTotals(entries)
    return {
      ...monthInfo(key), status, value: recordedAmount(totals.value, status, entries.length),
      customers: recordedAmount(totals.customers, status, entries.length),
      occasions: recordedAmount(totals.occasions, status, entries.length),
      quantity: product && (entries.length || status === "Complete") ? productQuantity(entries, product) : null,
      coverageNote: status === "Complete" ? undefined : status === "Partial" ? "Partial item coverage" : status,
    }
  })
}

export function categoryMonths(rows: ProductTransaction[], range: Range, coverage: CheckCoverage) {
  const byCategory = groupBy(rows, row => row.category.id)
  const categories = [...byCategory.entries()]
    .map(([id, entries]) => ({
      id,
      name: entries[0].category.name,
      total: productTotals(entries).value,
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
  const byMonth = groupBy(rows, row => row.date.slice(0, 7))
  const data = monthKeys(range.from, range.to).map(key => {
    const entries = byMonth.get(key) ?? []
    const month = monthRange(key)
    const status = coverage(
      { from: month.from < range.from ? range.from : month.from, to: month.to > range.to ? range.to : month.to },
      entries.length,
    )
    const monthCategories = groupBy(entries, row => row.category.id)
    const point: { short: string; label: string; coverageNote?: string; [key: string]: string | number | null | undefined } = {
      ...monthInfo(key),
      coverageNote: status === "Complete" ? undefined : status === "Partial" ? "Partial item coverage" : status,
    }
    for (const category of categories) {
      const catEntries = monthCategories.get(category.id) ?? []
      point[category.id] = recordedAmount(productTotals(catEntries).value, status, catEntries.length)
    }
    return point
  })
  return { data, categories }
}
