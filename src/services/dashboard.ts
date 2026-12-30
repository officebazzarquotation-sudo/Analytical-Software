import { addDays, DEMO_COVERAGE_START, periodBounds, subtractMonths, type Period } from "../domain/dates"
import { summarizeInvoices } from "../domain/financial/invoices"
import { groupSales, invoicesInPeriod, monthlySales, uniqueInvoices } from "../domain/financial/reporting"
import { buildFollowUpV2Records, type V2CustomerRecord } from "../domain/follow-ups/v2"
import type { OperationalTab } from "../domain/follow-ups/workflow"
import type { DemoState } from "../domain/types"
import { categorySummaries, productSummaries, productTotals, productTransactions } from "./product-analytics"
import type { CustomerOverview } from "./selectors"

export const customerActivityLabels = ["Active", "Inactive", "Lapsed", "Insufficient data"] as const

function buildDashboardFollowUps(state: DemoState, overview: CustomerOverview[], today: string) {
  const actionable = buildFollowUpV2Records(state, overview, today, { includeFinancialWeight: true })
    .filter(record => record.actionable)
    .sort((a, b) =>
      (b.lastPurchaseDate ?? "").localeCompare(a.lastPurchaseDate ?? "") ||
      b.priorityScore - a.priorityScore ||
      a.account.customer.name.localeCompare(b.account.customer.name),
    )
  const queues: Record<OperationalTab, V2CustomerRecord[]> & { immediate: V2CustomerRecord[] } = {
    "to-contact": [],
    "in-progress": [],
    "quotation-order": [],
    complaint: [],
    scheduled: [],
    completed: [],
    immediate: [],
  }
  for (const record of actionable) {
    queues[record.tab].push(record)
    if (record.tab !== "scheduled" && record.tab !== "completed") {
      queues.immediate.push(record)
    }
  }
  return queues
}

export function dashboardSummary(state: DemoState, overview: CustomerOverview[], period: Period, today: string) {
  const bounds = periodBounds(period)
  const end = bounds.to < today ? bounds.to : today
  const invoices = uniqueInvoices(invoicesInPeriod(state.invoices, period)
    .filter(invoice => invoice.source.billDate <= end))
  const coverageStart = state.coverageStart?.invoice ?? DEMO_COVERAGE_START
  const invoiceCoveredTo = state.coverage.invoice < today ? state.coverage.invoice : today
  const months = monthlySales(invoices, bounds.from, bounds.to).map(month => {
    const start = month.key + "-01"
    const finish = addDays(subtractMonths(start, -1), -1)
    const from = bounds.from > start ? bounds.from : start
    const to = bounds.to < finish ? bounds.to : finish
    const complete = from >= coverageStart && to <= invoiceCoveredTo
    const coverageNote = complete ? undefined : month.invoiceCount ? "Partial data" : "Unavailable"
    return {
      ...month, coverageNote,
      gross: complete || month.gross ? month.gross : null,
      gst: complete || month.gst ? month.gst : null,
      net: complete || month.net ? month.net : null,
    }
  })
  const productRows = productTransactions(state).filter(row => row.date >= bounds.from && row.date <= end)
  const matchedBills = new Set(productRows.map(row => row.item.invoiceBillNo))
  const missingItems = invoices.filter(invoice => !matchedBills.has(invoice.source.billNo)).length
  const followUps = buildDashboardFollowUps(state, overview, today)
  const activity = customerActivityLabels.map(status => ({ status, count: overview.filter(row => row.activity.status === status).length }))

  return {
    bounds, totals: summarizeInvoices(invoices), groups: groupSales(state.customers, invoices), months,
    productsSold: productTotals(productRows).products, products: productSummaries(productRows).slice(0, 5),
    categories: categorySummaries(productRows).slice(0, 5), missingItems,
    itemCoverageIncomplete: Boolean(!state.coverage.items || bounds.from > end || bounds.from < DEMO_COVERAGE_START || end > state.coverage.items || missingItems),
    activity, assessedThrough: invoiceCoveredTo, followUps,
    productRequirements: followUps.immediate
      .map(record => record.account.followUp)
      .filter(row => row.reasons.some(reason =>
        reason.kind === "Product Requirement" || reason.kind === "Category Requirement")),
    latestImport: state.imports.find(entry => entry.reportType !== "mobiles"),
  }
}
