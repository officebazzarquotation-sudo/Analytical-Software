import { useMemo, useState } from "react"
import { useDemo } from "@/app/demo-provider"
import { Empty, Field, SearchField, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { daysBetween, formatDays } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { FollowUpEvent } from "@/domain/types"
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
    for (const { product, category, item, date } of account.transactions) {
      if (date > today || (from && date < from) || (to && date > to) ||
          ![product.name, category.name].some(name => name.toLowerCase().includes(term))) continue
      const row = rows.get(product.id)
      if (row) {
        row.quantity += item.quantity
        if (date > row.last) row.last = date
        continue
      }
      const estimate = timing.get(product.id)
      rows.set(product.id, {
        name: product.name, category: category.name, last: date, quantity: item.quantity,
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

export function ConversationHistory({ events }: { events: FollowUpEvent[] }) {
  const { date } = useDemo()
  const [limit, setLimit] = useState(15)
  const ordered = useMemo(() => [...events].reverse().sort((a, b) => b.contactDate.localeCompare(a.contactDate)), [events])
  if (!ordered.length) return <Empty title="No conversations yet" detail="Recorded interactions will appear here." />
  return <ol className="workspace-timeline" aria-label="Conversation timeline">
    {ordered.slice(0, limit).map(event => <li key={event.id}>
      <div className="workspace-event-heading"><strong>{date(event.contactDate)} · {event.response}</strong><Status>{event.status}</Status></div>
      <ContactAttribution interaction={event} />
      {event.remarks && <p>{event.remarks}</p>}
      {event.nextDate && <p className="cell-note">Recorded callback {date(event.nextDate)}</p>}
    </li>)}
    {limit < ordered.length && <li><button type="button" className="text-link" onClick={() => setLimit(limit + 15)}>Show earlier interactions</button></li>}
  </ol>
}
