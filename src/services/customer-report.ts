import { subtractMonths, type Period } from "../domain/dates"
import type { Activity } from "../domain/customer-activity/activity"
import type { AmountType, DemoState } from "../domain/types"
import { salesAnalysis, recordedAmount } from "./sales-analysis"
import type { CustomerOverview } from "./selectors"

export const activityViews = [
  ["all", "Total Customers"], ["active", "Active Customers"], ["inactive", "Inactive Customers"],
  ["lapsed", "Lapsed Customers"], ["insufficient", "Cycle Not Established"],
] as const

export function customerActivityLabel(activity: Activity) {
  if (activity.status !== "Insufficient data") return activity.status
  return activity.last ? "Cycle not established" : "No purchases recorded"
}

export function customerReportSales(state: DemoState, period: Period, today: string, amount: AmountType = "gross", customerId?: string) {
  return salesAnalysis(state, period, today, {
    amount, customer: "", customerId, group: "", reference: "", monthlyComparison: "none", compareCustomers: Boolean(customerId),
  })
}

export function customerActivityMatches(activity: Activity, status: string) {
  if (status === "overdue") return activity.overdue > 0
  if (status === "approaching") return activity.approaching
  if (status === "insufficient" || status === "insufficient data") return activity.status === "Insufficient data"
  return status === "all" || activity.status.toLowerCase() === status
}

export function customerDirectory(overview: CustomerOverview[], report: ReturnType<typeof customerReportSales>, asOf: string, filters: {
  search: string; group: string; status: string; mobile: string; months: number
}) {
  const term = filters.search.trim().toLowerCase()
  const accounts = new Map(report.accounts.map(account => [account.id, account]))
  const threshold = subtractMonths(asOf, filters.months)
  return overview.filter(row => {
    const hasMobile = Boolean(row.customer.mobileNumbers?.length)
    return row.customer.name.toLowerCase().includes(term) && (!filters.group || row.group === filters.group) &&
      customerActivityMatches(row.activity, filters.status) &&
      (!filters.mobile || hasMobile === (filters.mobile === "available")) &&
      (!filters.months || (row.activity.last !== null && row.activity.last <= threshold))
  }).map(row => {
    const account = accounts.get(row.customer.id)
    const count = account?.invoiceCount ?? 0
    return { ...row, gross: recordedAmount(account?.gross ?? 0, report.coverage, count),
      invoiceCount: recordedAmount(count, report.coverage, count) }
  }).sort((a, b) =>
    (b.activity.last ?? "").localeCompare(a.activity.last ?? "") ||
    a.customer.name.localeCompare(b.customer.name),
  )
}

export function customerActivityExplanation(activity: Activity) {
  switch (activity.status) {
    case "Active": return "Purchasing within the usual historical cycle."
    case "Inactive": return "The gap since the last purchase is beyond the usual cycle."
    case "Lapsed": return "The purchase gap is unusually long compared with this account’s history."
    case "Insufficient data": return "At least three distinct purchase dates are needed to estimate a cycle."
  }
}
