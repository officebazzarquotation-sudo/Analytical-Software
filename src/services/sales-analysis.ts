import { customerGroup } from "../domain/customer-activity/activity"
import { addDays, daysBetween, DEMO_COVERAGE_START, periodBounds, subtractMonths, type Period } from "../domain/dates"
import { lastPurchase, summarizeInvoices } from "../domain/financial/invoices"
import { groupSales, monthlySales, uniqueInvoices } from "../domain/financial/reporting"
import type { AmountType, DemoState, Invoice } from "../domain/types"
import { groupBy } from "../utils/group-by"

type Range = ReturnType<typeof periodBounds>
export type Coverage = "Complete" | "Partial" | "Unavailable" | "Future"
export type ComparisonMode = "none" | "month" | "year"

export function salesCoverage(range: Range, cutoff: string, today: string, count: number, start = DEMO_COVERAGE_START): Coverage {
  if (range.from > today) return "Future"
  if (cutoff && range.from >= start && range.to <= cutoff && range.to <= today) return "Complete"
  return count || (cutoff && range.from <= cutoff && range.to >= start) ? "Partial" : "Unavailable"
}

function monthBounds(key: string): Range {
  const from = key + "-01"
  return { from, to: addDays(subtractMonths(from, -1), -1) }
}

export function monthlyComparisonRange(month: string, range: Range, mode: Exclude<ComparisonMode, "none">): Range | null {
  const base = monthBounds(month)
  const previous = monthBounds(subtractMonths(base.from, mode === "year" ? 12 : 1).slice(0, 7))
  if (range.from === base.from && range.to === base.to) return previous
  const from = addDays(previous.from, daysBetween(base.from, range.from))
  const to = addDays(from, daysBetween(range.from, range.to))
  return to <= previous.to ? { from, to } : null
}

export function compareReportAmounts(current: number | null, previous: number | null, reason?: string) {
  if (reason || current === null || previous === null) return {
    current, previous, difference: null, percentage: null, note: reason ?? "Report coverage is incomplete",
  }
  const difference = current - previous
  return {
    current, previous, difference, percentage: previous > 0 ? difference / previous * 100 : null,
    note: previous < 0 ? "Prior amount is negative" : previous === 0
      ? current > 0 ? "New sales" : current === 0 ? "Both amounts are zero" : "Prior amount is zero" : "",
  }
}

export function recordedAmount(amount: number, coverage: Coverage, count: number) {
  return coverage === "Complete" || count > 0 ? amount : null
}

export function invoiceMatchesReference({ source }: Invoice, search: string) {
  const reference = search.trim().toLowerCase()
  return !reference || [source.billNo, source.poNo].some(value => value.toLowerCase().includes(reference))
}

export function salesAnalysis(state: DemoState, period: Period, today: string, filters: {
  customer: string; customerId?: string; group: string; reference: string; amount: AmountType; monthlyComparison: ComparisonMode; compareCustomers: boolean
}) {
  const range = periodBounds(period)
  const cutoff = state.coverage.invoice
  const coverageStart = state.coverageStart?.invoice
  const name = filters.customer.trim().toLowerCase()
  const customers = state.customers.filter(customer =>
    (!filters.customerId || customer.id === filters.customerId) && customer.name.toLowerCase().includes(name) &&
    (!filters.group || customerGroup(customer.name) === filters.group))
  const ids = new Set(customers.map(customer => customer.id))
  const history = uniqueInvoices(state.invoices).filter(invoice => invoice.source.billDate <= today)
  const eligible = history.filter(invoice => ids.has(invoice.customerId) && invoiceMatchesReference(invoice, filters.reference))
  const between = (rows: Invoice[], dates: Range) =>
    rows.filter(({ source }) => source.billDate >= dates.from && source.billDate <= dates.to)
  const invoices = between(eligible, range).sort((a, b) => b.source.billDate.localeCompare(a.source.billDate))
  const totals = summarizeInvoices(invoices)
  const coverage = salesCoverage(range, cutoff, today, totals.invoiceCount, coverageStart)
  const selectedAmount = filters.amount

  const months = monthlySales(invoices, range.from, range.to).map(month => {
    const calendar = monthBounds(month.key)
    const slice = { from: range.from > calendar.from ? range.from : calendar.from, to: range.to < calendar.to ? range.to : calendar.to }
    const status = salesCoverage(slice, cutoff, today, month.invoiceCount, coverageStart)
    let comparison
    if (filters.monthlyComparison !== "none") {
      const prior = monthlyComparisonRange(month.key, slice, filters.monthlyComparison)
      const previous = prior ? summarizeInvoices(between(eligible, prior)) : undefined
      const priorComplete = prior && previous && salesCoverage(prior, cutoff, today, previous.invoiceCount, coverageStart) === "Complete"
      comparison = compareReportAmounts(recordedAmount(month[selectedAmount], status, month.invoiceCount),
        priorComplete ? previous[selectedAmount] : null,
        status !== "Complete" ? "Current interval lacks complete coverage" :
          !prior ? "Prior month cannot fit the selected days" : !priorComplete ? "Prior interval lacks complete coverage" : undefined)
    }
    return { ...month, slice, calendar, coverage: status, comparison }
  })

  const fullMonths = range.from.endsWith("-01") && range.to === monthBounds(range.to.slice(0, 7)).to
  const priorEnd = subtractMonths(range.to, 12)
  const priorYear = { from: subtractMonths(range.from, 12), to: fullMonths ? monthBounds(priorEnd.slice(0, 7)).to : priorEnd }
  const aligned = fullMonths || (range.from.slice(5) === priorYear.from.slice(5) &&
    range.to.slice(5) === priorYear.to.slice(5) && daysBetween(range.from, range.to) === daysBetween(priorYear.from, priorYear.to))
  const priorAccountRows = filters.compareCustomers ? between(eligible, priorYear) : []
  const priorStatus = salesCoverage(priorYear, cutoff, today, priorAccountRows.length, coverageStart)
  const accountsById = groupBy(invoices, invoice => invoice.customerId)
  const priorById = groupBy(priorAccountRows, invoice => invoice.customerId)
  const historyById = groupBy(history, invoice => invoice.customerId)
  const accounts = customers.flatMap(customer => {
    const entries = accountsById.get(customer.id)
    const previous = priorById.get(customer.id) ?? []
    if (!entries && !filters.customerId && !(filters.compareCustomers && aligned && priorStatus === "Complete" && previous.length)) return []
    const sum = summarizeInvoices(entries ?? [])
    const comparison = filters.compareCustomers
      ? compareReportAmounts(recordedAmount(sum[selectedAmount], coverage, sum.invoiceCount),
          aligned && priorStatus === "Complete" ? summarizeInvoices(previous)[selectedAmount] : null,
          coverage !== "Complete" ? "Current interval lacks complete coverage" :
            !aligned ? "Prior year cannot fit the selected days" : priorStatus !== "Complete" ? "Prior interval lacks complete coverage" : undefined)
      : undefined
    return { ...customer, ...sum, last: lastPurchase(historyById.get(customer.id) ?? []),
      amounts: monthlySales(entries ?? [], range.from, range.to), comparison }
  })
  const groups = groupSales(state.customers, invoices).filter(row => !filters.group || row.group === filters.group)
  const customerGroups = new Map(customers.map(customer => [customer.id, customerGroup(customer.name)]))
  const matrix = groups.map(group => ({ ...group, amounts: monthlySales(
    invoices.filter(invoice => customerGroups.get(invoice.customerId) === group.group),
    range.from, range.to,
  ) }))
  const share = (value: number) => totals[selectedAmount] > 0 ? value / totals[selectedAmount] * 100 : null
  return { range, priorYear, coverage, totals, invoices, months, accounts, groups, matrix, share }
}

export type SalesAnalysis = ReturnType<typeof salesAnalysis>
export type SalesComparison = ReturnType<typeof compareReportAmounts>
