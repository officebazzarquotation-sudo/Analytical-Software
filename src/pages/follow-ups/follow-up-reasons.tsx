import { memo } from "react"
import { useDemo } from "@/app/demo-provider"
import { daysBetween, formatDays } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { FollowUpRow } from "@/domain/follow-ups/follow-ups"
import type { FollowUpReason } from "@/domain/products/types"
import type { ScopedActivity } from "@/services/product-analytics"

const sections = ["Customer Activity", "Product Requirements", "Category Requirements", "Sales Decline", "Potential Opportunities"] as const
type Section = typeof sections[number]

function describe(reason: FollowUpReason, purchase: ScopedActivity[]) {
  const [scope, id] = reason.id.split(":")
  const activity = purchase.find(entry =>
    (scope === "decline" || scope === "opportunity" ? entry.scope === "Category" : entry.scope === scope) &&
    entry.id === (scope === "opportunity" ? "printers" : id))
  const name = activity?.name ?? "Purchase"
  const info = (section: Section, label: string, priority: number) => ({ reason, activity, section, label, priority })
  switch (reason.kind) {
    case "Customer Recovery": return info("Customer Activity", "Customer lapsed", 0)
    case "Repeat Purchase": return info("Customer Activity", scope === "customer" ? "Purchase cycle exceeded" : "Repeat purchase expected", scope === "customer" ? 1 : 4)
    case "Product Requirement":
    case "Category Requirement": {
      const section = reason.kind === "Product Requirement" ? "Product Requirements" : "Category Requirements"
      return activity?.review
        ? info(section, name + " relationship review", 5)
        : info(section, name + " purchase overdue", 2)
    }
    case "Sales Decline": return info("Sales Decline", name + " sales decline", 3)
    case "New Sales Opportunity": return info("Potential Opportunities", "Related supplies opportunity", 6)
  }
}

export function useReasonPresentation(row: FollowUpRow) {
  const { overview } = useDemo()
  const purchase = overview.find(entry => entry.customer.id === row.customer.id)?.purchase ?? []
  return presentReasons(row, purchase)
}

export function presentReasons(row: FollowUpRow, purchase: ScopedActivity[]) {
  return row.allReasons.map(reason => describe(reason, purchase)).sort((a, b) => a.priority - b.priority)
}

export const FollowUpReasonDetails = memo(function FollowUpReasonDetails({ row, items }: { row: FollowUpRow; items: ReturnType<typeof useReasonPresentation> }) {
  const { date, state, today, overview } = useDemo()
  const account = overview.find(entry => entry.customer.id === row.customer.id)
  const matchedBills = new Set(account?.transactions.map(entry => entry.item.invoiceBillNo))
  const missingItems = account?.invoices.some(invoice => invoice.source.billDate <= today && !matchedBills.has(invoice.source.billNo))
  const itemCutoff = state.coverage.items < state.coverage.invoice ? state.coverage.items : state.coverage.invoice
  const itemTimingLimited = Boolean(missingItems) || daysBetween(itemCutoff, today) > purchaseRules.freshnessDays
  const open = new Set(row.reasons.map(reason => reason.id))
  const someItemTimingLimited = items.some(entry => entry.section !== "Customer Activity" &&
    (itemTimingLimited || Boolean(entry.activity?.last && entry.activity.last > itemCutoff)))
  return <div className="reason-details">
    {someItemTimingLimited && <p className="reason-coverage-note">
      Item evidence is incomplete or out of date. Check with the customer before relying on a purchase estimate.
    </p>}
    {sections.map(section => {
      const entries = items.filter(item => item.section === section)
      if (!entries.length && section !== "Customer Activity") return null
      const accountScope = section === "Customer Activity"
      const coverage = accountScope ? state.coverage.invoice : itemCutoff
      const asOf = coverage < today ? coverage : today
      return <section key={section}>
        <h3>{section}</h3>
        <small>{accountScope ? "Invoice" : "Item"} evidence assessed through {date(asOf)}</small>
        {section === "Customer Activity" && <dl>
          <div><dt>Overall activity</dt><dd>{row.incompleteInvoiceHistory ? "Historical invoice coverage incomplete" : row.activity.status}</dd></div>
          {row.activity.last && <div><dt>Last purchase</dt><dd>{date(row.activity.last)}</dd></div>}
          {row.activity.cycle != null && <div><dt>Purchase cycle</dt><dd>{formatDays(row.activity.cycle)}</dd></div>}
          {!row.incompleteInvoiceHistory && row.activity.expected && row.activity.graceEnd && <>
            <div><dt>Expected purchase date</dt><dd>{date(row.activity.expected)}</dd></div>
            <div><dt>Grace period</dt><dd>{formatDays(row.activity.graceDays)}</dd></div>
            <div><dt>Grace period end date</dt><dd>{date(row.activity.graceEnd)}</dd></div>
            <div><dt>Overdue days after grace period</dt><dd>{formatDays(row.activity.overdue)}</dd></div>
          </>}
        </dl>}
        {entries.map(({ reason, label, activity }) => <div className="reason-entry" key={reason.id}>
          {row.incompleteInvoiceHistory && reason.id.startsWith("customer:") ? <p>Purchase timing needs more complete invoice history.</p> :
            <><strong>{label}</strong>{!open.has(reason.id) && <small> · Completed</small>}<p>{reason.detail}</p></>}
          {activity && <dl>
            {activity.last && <div><dt>Last purchase</dt><dd>{date(activity.last)}</dd></div>}
            {!itemTimingLimited && activity.cycle != null && <div><dt>Purchase cycle</dt><dd>{formatDays(activity.cycle)}</dd></div>}
            {!itemTimingLimited && activity.last && activity.last <= itemCutoff && activity.expected && activity.graceEnd && <>
              <div><dt>Expected purchase date</dt><dd>{date(activity.expected)}</dd></div>
              <div><dt>Grace period</dt><dd>{formatDays(activity.graceDays)}</dd></div>
              <div><dt>Grace period end date</dt><dd>{date(activity.graceEnd)}</dd></div>
              <div><dt>Overdue days after grace period</dt><dd>{formatDays(activity.overdueDays)}</dd></div>
              {activity.start && activity.end && <div><dt>Expected window</dt><dd>{date(activity.start)} – {date(activity.end)}</dd></div>}
            </>}
          </dl>}
        </div>)}
      </section>
    })}
  </div>
})
