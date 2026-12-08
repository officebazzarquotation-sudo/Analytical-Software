import { calculateActivity, customerGroup } from "../domain/customer-activity/activity"
import { formatDays } from "../domain/dates"
import { summarizeInvoices } from "../domain/financial/invoices"
import { buildFollowUp } from "../domain/follow-ups/follow-ups"
import type { DemoState, Invoice } from "../domain/types"
import { customerPurchaseActivity, productFollowUpReasons, productTransactions } from "./product-analytics"
import { groupBy } from "../utils/group-by"

export function customerOverview(state: DemoState, today: string) {
  const customerItems = groupBy(productTransactions(state), row => row.customer.id)
  const byCustomer = new Map<string, Invoice[]>()
  for (const invoice of state.invoices) {
    const entries = byCustomer.get(invoice.customerId) ?? []
    entries.push(invoice)
    byCustomer.set(invoice.customerId, entries)
  }
  return state.customers.map(customer => {
    const invoices = byCustomer.get(customer.id) ?? []
    const activity = calculateActivity(invoices, today, state.coverage.invoice)
    const transactions = customerItems.get(customer.id) ?? []
    const purchase = customerPurchaseActivity(transactions, state.coverage.items < today ? state.coverage.items : today, today)
    return {
      customer, invoices, activity, purchase, transactions, group: customerGroup(customer.name),
      followUp: buildFollowUp(customer, activity, state.followUps, today, productFollowUpReasons(purchase, state.coverage.items)),
      totals: summarizeInvoices(invoices),
    }
  })
}

export type CustomerOverview = ReturnType<typeof customerOverview>[number]

export interface Notice {
  id: string
  kind: "purchase" | "today" | "callback" | "import"
  title: string
  detail: string
  to: string
}

export function notifications(state: DemoState, overview: CustomerOverview[], today: string): Notice[] {
  const imports: Notice[] = state.imports.map(item => ({
    id: item.id, kind: "import", title: "Simulated import successful",
    detail: item.added + (item.reportType === "items" ? " demo item lines added." : " demo invoices added."),
    to: item.reportType === "items" ? "/import?report=items" : "/import",
  }))

  const callbacks: Notice[] = []
  const purchases: Notice[] = []
  for (const { customer, activity, followUp } of overview) {
    const to = "/follow-ups?customer=" + customer.id
    if (followUp.immediate && followUp.nextDate) {
      const kind = followUp.nextDate === today ? "today" : "callback"
      callbacks.push({
        id: kind + ":" + customer.id + ":" + followUp.nextDate, kind,
        title: kind === "today" ? "Callback scheduled for today" : "Overdue callback",
        detail: customer.name, to,
      })
    } else if (followUp.reasons.length && followUp.immediate) {
      purchases.push({
        id: "purchase:" + customer.id + ":" + followUp.reasons.map(reason => reason.id).join(","), kind: "purchase",
        title: activity.overdue ? "Purchase cycle exceeded" : "Product purchase review",
        detail: customer.name + " · " + (activity.overdue ? formatDays(activity.overdue) + " overdue" : followUp.reasons[0].detail), to,
      })
    }
  }
  return [...imports, ...callbacks, ...purchases]
}
