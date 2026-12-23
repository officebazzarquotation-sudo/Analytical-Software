import { useEffect, useMemo, useState } from "react"
import { useDemo } from "@/app/demo-provider"
import { Empty, Field, SearchField, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { daysBetween, formatDays } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { FollowUpAuditEntry, FollowUpEvent } from "@/domain/types"
import type { CustomerOverview } from "@/services/selectors"
import { ContactAttribution } from "./contact-attribution"

const quantity = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 })

export function PurchaseHistory({ account }: { account: CustomerOverview }) {
  const { date, state, today } = useDemo()
  const [search, setSearch] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const cutoff = state.coverage.items < state.coverage.invoice ? state.coverage.items : state.coverage.invoice
  const matchedBills = useMemo(() => new Set(account.transactions.map(row => row.item.invoiceBillNo)), [account.transactions])
  const incomplete = !cutoff || daysBetween(cutoff, today) > purchaseRules.freshnessDays ||
    account.invoices.some(invoice => invoice.source.billDate <= today && (!matchedBills.has(invoice.source.billNo) ||
      invoice.source.billDate > cutoff || Boolean(state.coverageStart?.items && invoice.source.billDate < state.coverageStart.items)))
  const products = useMemo(() => {
    const term = search.trim().toLowerCase()
    const rows = new Map<string, { name: string; category: string; last: string; quantity: number; cycle?: number; expected?: string; graceDays?: number; graceEnd?: string; overdueDays?: number }>()
    const timing = new Map(account.purchase.filter(entry => entry.scope === "Product").map(entry => [entry.id, entry]))
    for (const { product, category, item, date: txDate } of account.transactions) {
      if (txDate > today || (from && txDate < from) || (to && txDate > to) ||
          ![product.name, category.name].some(name => name.toLowerCase().includes(term))) continue
      const row = rows.get(product.id)
      if (row) {
        row.quantity += item.quantity
        if (txDate > row.last) row.last = txDate
        continue
      }
      const estimate = timing.get(product.id)
      rows.set(product.id, {
        name: product.name, category: category.name, last: txDate, quantity: item.quantity,
        cycle: !incomplete ? estimate?.cycle ?? undefined : undefined,
        expected: !incomplete && estimate?.expected ? estimate.expected : undefined,
        graceDays: !incomplete && estimate?.expected ? estimate.graceDays : undefined,
        graceEnd: !incomplete && estimate?.graceEnd ? estimate.graceEnd : undefined,
        overdueDays: !incomplete && estimate?.expected ? estimate.overdueDays : undefined,
      })
    }
    return [...rows.values()].sort((a, b) => b.last.localeCompare(a.last) || a.name.localeCompare(b.name))
  }, [account, search, from, to, today, incomplete])

  return <section className="workspace-purchases" aria-label="Verified purchase history">
    {incomplete && <p className="feedback freshness-warning">Itemwise coverage is incomplete or out of date. Only verified purchases are shown.</p>}
    <div className="workspace-purchase-filters">
      <Field label="Product search"><SearchField label="Search products" value={search} onChange={setSearch} /></Field>
      <Field label="Purchased from"><input aria-label="Purchased from" type="date" className="control" max={to || today}
        value={from} onChange={event => setFrom(event.target.value)} /></Field>
      <Field label="Purchased through"><input aria-label="Purchased through" type="date" className="control" min={from} max={today}
        value={to} onChange={event => setTo(event.target.value)} /></Field>
    </div>
    <DataTable data={products} caption="Verified product purchases" pageSize={8} emptyDetail={account.transactions.length ?
      "No verified purchases match these filters." : "This customer has no verified itemwise purchases."} columns={[
      { header: "Product", accessorKey: "name", cell: ({ row }) => <><strong>{row.original.name}</strong><small className="cell-note">{row.original.category}</small></> },
      { header: "Last purchased", accessorKey: "last", cell: ({ row }) => date(row.original.last) },
      { header: "Quantity", accessorKey: "quantity", cell: ({ row }) => quantity.format(row.original.quantity) },
      { header: "Cycle / estimated requirement", id: "timing", cell: ({ row: { original } }) => <>
        {original.cycle ? `About every ${formatDays(original.cycle)}` : "—"}
        {original.expected && original.graceEnd && <>
          <small className="cell-note">Expected {date(original.expected)} · Grace {formatDays(original.graceDays ?? purchaseRules.graceDays)}</small>
          <small className="cell-note">Grace ends {date(original.graceEnd)} · Overdue after grace {formatDays(original.overdueDays ?? 0)}</small>
        </>}
      </> },
    ]} />
  </section>
}

const AUDIT_LABELS: Record<FollowUpAuditEntry["actionType"], string> = {
  follow_up_recorded: "Follow-up recorded",
  assignment_changed: "Assignment updated",
  priority_changed: "Priority updated",
  verification_changed: "Verification updated",
  status_changed: "Status updated",
  auto_generated: "Auto-generated task",
  auto_resolved: "Auto-resolved by invoice",
  config_changed: "Rules changed",
  import_reassessment: "Invoice import reassessment",
  suppression_changed: "Suppression updated",
}

export function ConversationHistory({ events, customerId }: { events: FollowUpEvent[]; customerId?: string }) {
  const { date, repository } = useDemo()
  const [limit, setLimit] = useState(15)
  const [audit, setAudit] = useState<FollowUpAuditEntry[]>([])
  const [showAudit, setShowAudit] = useState(false)

  useEffect(() => {
    if (!customerId || !repository.getCustomerAuditLog || !showAudit) return
    let active = true
    void repository.getCustomerAuditLog(customerId)
      .then(entries => { if (active) setAudit(entries) })
      .catch(() => { if (active) setAudit([]) })
    return () => { active = false }
  }, [customerId, repository, showAudit, events.length])

  const ordered = useMemo(() => [...events].reverse().sort((a, b) => b.contactDate.localeCompare(a.contactDate)), [events])

  return <div className="v2-history-wrap">
    {!ordered.length ? <Empty title="No conversations yet" detail="Recorded interactions will appear here." /> : (
      <ol className="workspace-timeline" aria-label="Conversation timeline">
        {ordered.slice(0, limit).map(event => <li key={event.id}>
          <div className="workspace-event-heading">
            <strong>{date(event.contactDate)} · {event.outcome ?? event.response}</strong>
            <div className="inline-actions">
              {event.priority && <span className={"v2-prio v2-prio-" + event.priority.toLowerCase()}>{event.priority}</span>}
              <Status>{event.status}</Status>
            </div>
          </div>
          <ContactAttribution interaction={event} />
          {event.authenticatedAccount && <small className="cell-note">Account: {event.authenticatedAccount}</small>}
          {event.customerRequirements && <p className="v2-event-req"><strong>Requirement:</strong> {event.customerRequirements}</p>}
          {event.remarks && <p>{event.remarks}</p>}
          {event.nextAction && <p className="cell-note">Next action: {event.nextAction}</p>}
          {event.nextDate && <p className="cell-note">Recorded callback {date(event.nextDate)}{event.nextTime ? ` at ${event.nextTime}` : ""}</p>}
        </li>)}
        {limit < ordered.length && <li><button type="button" className="text-link" onClick={() => setLimit(limit + 15)}>Show earlier interactions</button></li>}
      </ol>
    )}
    {customerId && repository.getCustomerAuditLog && (
      <details className="v2-audit-details" open={showAudit} onToggle={e => setShowAudit(e.currentTarget.open)}>
        <summary>Audit Trail (assignments, priority, verification &amp; system actions)</summary>
        {!audit.length ? <p className="cell-note">No audit events recorded yet.</p> : (
          <ul className="v2-audit-list">
            {audit.map(entry => <li key={String(entry.id)}>
              <div>
                <strong>{AUDIT_LABELS[entry.actionType] ?? entry.actionType}</strong>
                <small className="cell-note"> · Account: {entry.actorAccount || "system"}{entry.followUpBy ? ` · Marketer: ${entry.followUpBy}` : ""}</small>
              </div>
              <small className="cell-note">{new Date(entry.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</small>
            </li>)}
          </ul>
        )}
      </details>
    )}
  </div>
}
