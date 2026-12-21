import { calculateActivity, customerGroup } from "../domain/customer-activity/activity"
import { formatDays } from "../domain/dates"
import { summarizeInvoices } from "../domain/financial/invoices"
import { buildFollowUp } from "../domain/follow-ups/follow-ups"
import { isSalesResponse, responseWorkflow } from "../domain/follow-ups/workflow"
import type { DemoState, Invoice } from "../domain/types"
import { customerPurchaseActivity, productFollowUpReasons, productTransactions } from "./product-analytics"
import { groupBy } from "../utils/group-by"

export function customerOverview(state: DemoState, today: string) {
  const customerItems = groupBy(productTransactions(state), row => row.customer.id)
  const customerEvents = groupBy(state.followUps, event => event.customerId)
  const byCustomer = new Map<string, Invoice[]>()
  for (const invoice of state.invoices) {
    const entries = byCustomer.get(invoice.customerId) ?? []
    entries.push(invoice)
    byCustomer.set(invoice.customerId, entries)
  }
  return state.customers.map(customer => {
    const invoices = byCustomer.get(customer.id) ?? []
    const activity = calculateActivity(invoices, today, state.coverage.invoice)
    const invoiceStart = state.coverageStart?.invoice
    const incompleteInvoiceHistory = Boolean(activity.last && invoiceStart && activity.last < invoiceStart)
    const transactions = customerItems.get(customer.id) ?? []
    const itemCoverage = state.coverage.items && state.coverage.invoice
      ? (state.coverage.items < state.coverage.invoice ? state.coverage.items : state.coverage.invoice)
      : ""
    const itemAsOf = itemCoverage ? (itemCoverage < today ? itemCoverage : today) : ""
    const purchase = customerPurchaseActivity(transactions, itemAsOf, today)
    return {
      customer, invoices, activity, purchase, transactions, group: customerGroup(customer.name),
      followUp: buildFollowUp(customer, activity, customerEvents.get(customer.id) ?? [], today,
        productFollowUpReasons(purchase, itemAsOf), incompleteInvoiceHistory),
      totals: summarizeInvoices(invoices),
    }
  })
}

export type CustomerOverview = ReturnType<typeof customerOverview>[number]

export interface Notice {
  id: string
  kind: "purchase" | "today" | "callback" | "import" | "sales"
  title: string
  detail: string
  to: string
}

export function notifications(state: DemoState, overview: CustomerOverview[], today: string): Notice[] {
  const imports: Notice[] = state.imports.map(item => ({
    id: item.id, kind: "import", title: state.mode === "live" ? "Import completed" : "Simulated import successful",
    detail: item.added + (item.reportType === "items" ? " item lines added." :
      item.reportType === "mobiles" ? " customer contacts imported." : " invoices added."),
    to: item.reportType === "invoice" ? "/import" : "/import?report=" + item.reportType,
  }))

  const callbacks: Notice[] = []
  const purchases: Notice[] = []
  const readIds = new Set(state.readNotifications)
  for (const { customer, activity, followUp } of overview) {
    const to = "/follow-ups?tab=" + followUp.tab + "&customer=" + encodeURIComponent(customer.id)
    const response = followUp.latestResponse
    if (followUp.callbackDue && followUp.nextDate) {
      const kind = followUp.nextDate === today ? "today" : "callback"
      const key = customer.id + ":" + followUp.nextDate
      const previousId = "callback:" + key
      callbacks.push({
        id: readIds.has(previousId) ? previousId : "today:" + key, kind,
        title: kind === "today" ? "Callback scheduled for today" : "Overdue callback",
        detail: customer.name, to,
      })
    } else if (response && isSalesResponse(response) && followUp.immediate) {
      purchases.push({ id: "sales:" + followUp.attemptId, kind: "sales", title: response,
        detail: customer.name + " · " + responseWorkflow[response].action, to })
    } else if (followUp.reasons.length && followUp.immediate) {
      const overdue = followUp.reasons.some(reason => reason.id.startsWith("customer:"))
      purchases.push({
        id: "purchase:" + customer.id + ":" + followUp.reasons.map(reason => reason.id).join(","), kind: "purchase",
        title: overdue ? "Purchase cycle exceeded" : "Product purchase review",
        detail: customer.name + " · " + (overdue ? formatDays(activity.overdue) + " overdue" : followUp.reasons[0].detail), to,
      })
    }
  }
  return [...imports, ...callbacks, ...purchases]
}
