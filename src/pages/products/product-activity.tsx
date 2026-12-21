import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DataTable } from "@/components/tables/data-table"
import { daysBetween, formatDays } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { Customer } from "@/domain/types"
import type { ScopedActivity } from "@/services/product-analytics"
import { categoryUrl, productUrl } from "./product-links"
import { quantityLabel } from "./product-components"

export type ProductActivityRow = ScopedActivity & { customer: Customer; reliable: boolean }
export const activityStatuses = ["On track", "Purchase expected", "Follow-up required", "Review suggested", "Occasional", "Insufficient history"]

export function timingAvailable(last: string | null, cutoff: string, today: string, missingItems = false) {
  return Boolean(last && last <= cutoff && !missingItems && daysBetween(cutoff, today) <= purchaseRules.freshnessDays)
}

export function activityRecommendation(row: ProductActivityRow) {
  if (!row.reliable) return "Check item coverage"
  if (row.overdue) return "Regular purchase overdue"
  if (row.review) return "Relationship review"
  if (row.scope === "Category" && row.decline) return "Review lower category sales"
  if (row.pattern === "Irregular") return "Irregular purchasing pattern"
  if (row.status === "Insufficient history") return "Insufficient purchase history"
  if (row.status === "Occasional") return "Discuss when relevant"
  return row.status === "On track" ? "Within usual cycle" : "Purchase expected"
}

export function purchaseWindow(row: ProductActivityRow, date: (value: string | null) => string) {
  return row.reliable && row.start ? date(row.start) + " – " + date(row.end) : "—"
}

export function ProductActivityTable({ rows, scope, showCustomer = true }: {
  rows: ProductActivityRow[]; scope: "Product" | "Category"; showCustomer?: boolean
}) {
  const { date, state } = useDemo()
  const [selected, select] = useState<ProductActivityRow>()
  const customerColumn: ColumnDef<ProductActivityRow> = { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) =>
    <Link className="table-link" to={"/customers/" + row.original.customer.id + "?tab=activity"}>{row.original.customer.name}</Link> }
  const natureColumn: ColumnDef<ProductActivityRow> = { header: "Purchasing Nature", accessorFn: row => row.entries[0]?.product.nature }
  const columns: ColumnDef<ProductActivityRow>[] = [
    ...(showCustomer ? [customerColumn] : []),
    { header: scope, accessorKey: "name", cell: ({ row: { original } }) =>
      <Link className="table-link" to={original.scope === "Category" ? categoryUrl(original.id) : productUrl(original.id, original.customer.name)}>{original.name}</Link> },
    ...(!showCustomer && scope === "Product" ? [natureColumn] : []),
    { header: "Last Purchase", accessorKey: "last", cell: ({ row }) => date(row.original.last) },
    { header: "Typical Cycle", accessorFn: row => row.reliable ? row.cycle : null, cell: ({ getValue }) => getValue() ? formatDays(Number(getValue())) : "—" },
    { header: "Expected Window", accessorFn: row => row.reliable ? row.start : null, cell: ({ row }) => purchaseWindow(row.original, date) },
    { header: "Activity Status", accessorFn: row => row.reliable ? row.status : "", cell: ({ row }) =>
      row.original.reliable ? <Status>{row.original.status}</Status> : "—" },
    { header: "Recommendation", accessorFn: activityRecommendation, cell: ({ row }) =>
      <><span className="product-recommendation">{activityRecommendation(row.original)}</span>
        <button type="button" className="table-link product-activity-details" onClick={() => select(row.original)}
          aria-label={"Details for " + row.original.customer.name + " · " + row.original.name}>Details</button></> },
  ]
  const dates = selected ? [...new Set(selected.entries.map(row => row.date))].sort() : []
  const recent = dates.slice(-9)
  const intervals = recent.slice(1).map((day, index) => daysBetween(recent[index], day))
  const latest = selected?.entries.filter(row => row.date === selected.last) ?? []
  return <>
    <DataTable data={rows} columns={columns} caption="Purchase activity" tableClassName="product-activity-table"
      emptyDetail="No purchase activity matches these filters." />
    <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) select(undefined) }}>
      {selected && <DialogContent>
        <DialogHeader><DialogTitle>{selected.name} · {selected.customer.name}</DialogTitle>
          <DialogDescription>Purchase activity details based on verified history.</DialogDescription></DialogHeader>
        <dl className="invoice-fields">
          <div><dt>Item coverage through</dt><dd>{date(state.coverage.items)}</dd></div>
          <div><dt>Last purchase date</dt><dd>{date(selected.last)}</dd></div>
          <div><dt>Purchase cycle</dt><dd>{selected.reliable && selected.cycle != null ? formatDays(selected.cycle) : "—"}</dd></div>
          <div><dt>Expected purchase date</dt><dd>{selected.reliable && selected.expected ? date(selected.expected) : "—"}</dd></div>
          <div><dt>Grace period</dt><dd>{formatDays(selected.graceDays)}</dd></div>
          <div><dt>Grace period end date</dt><dd>{selected.reliable && selected.graceEnd ? date(selected.graceEnd) : "—"}</dd></div>
          <div><dt>Overdue days after grace period</dt><dd>{selected.reliable && selected.graceEnd ? formatDays(selected.overdueDays) : "—"}</dd></div>
          <div><dt>Expected window</dt><dd>{purchaseWindow(selected, date)}</dd></div>
          <div><dt>Recent purchase dates</dt><dd>{recent.map(date).join(", ")}</dd></div>
          <div><dt>Recent intervals</dt><dd>{intervals.length ? intervals.map(formatDays).join(", ") : "—"}</dd></div>
        </dl>
        <p>{selected.reliable ? selected.recommendation : "Timing is unavailable because item history is incomplete or out of date."}</p>
        {latest.length > 0 && <section><h3>Latest recorded item lines</h3><ul className="product-evidence">
          {latest.map(({ item, product }) => <li key={item.id}>{product.name} · {quantityLabel(item.quantity, product)}{!product.unit && " (unit unknown)"}</li>)}
        </ul></section>}
        <Button asChild variant="outline"><Link to={"/follow-ups?customer=" + selected.customer.id}>View customer follow-up</Link></Button>
      </DialogContent>}
    </Dialog>
  </>
}
