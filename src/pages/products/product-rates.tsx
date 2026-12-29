import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { ArrowDownRight, ArrowUpRight, BadgeIndianRupee, History, Pencil, ReceiptText, Tag } from "lucide-react"
import { Link } from "react-router-dom"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Panel } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { inr } from "@/domain/financial/invoices"
import { formatPaiseInput, parseRupeesToPaise, rateVariance } from "@/domain/products/rates"
import { unclassifiedCategory } from "@/domain/products/types"
import type { ProductRateSummary, ProductTransaction } from "@/services/product-analytics"
import { quantityLabel } from "./product-components"
import { productUrl } from "./product-links"

export const RATE_FILTERS = [
  ["", "All products"],
  ["billed", "With billed rates"],
  ["configured", "Standard or MRP set"],
  ["missing", "Missing standard rate"],
  ["below", "Below standard rate"],
  ["changed", "Rate changed in period"],
] as const

export type RateFilter = typeof RATE_FILTERS[number][0]

function VarianceBadge({ diffPaise, pct }: { diffPaise: number | null; pct: number | null }) {
  if (diffPaise === null) return <span className="muted-cell">—</span>
  if (diffPaise === 0) return <span className="muted-cell">At standard</span>
  const positive = diffPaise > 0
  return (
    <span className={positive ? "positive rate-variance" : "negative rate-variance"}>
      {positive ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
      <span>{positive ? "+" : ""}{inr(diffPaise)}</span>
      {pct !== null && <small>{positive ? "+" : ""}{pct.toFixed(1)}%</small>}
    </span>
  )
}

export function ProductRateMetrics({ rows }: { rows: ProductRateSummary[] }) {
  const pricedCount = rows.filter(row => row.standardRatePaise !== null || row.mrpPaise !== null).length
  const billedCount = rows.filter(row => row.latestRatePaise !== null).length
  const belowStandardCount = rows.filter(row => row.varianceVsStandardPaise !== null && row.varianceVsStandardPaise < 0).length
  const changedCount = rows.filter(row => row.rateChanged).length

  return (
    <div className="metric-grid product-metrics rate-metrics">
      <section className="metric">
        <div className="metric-head"><h2>With Billed Rates</h2><span className="metric-icon tone-blue"><ReceiptText size={16} /></span></div>
        <strong className="metric-number">{billedCount}</strong>
      </section>
      <section className="metric">
        <div className="metric-head"><h2>Standard / MRP Set</h2><span className="metric-icon tone-blue"><Tag size={16} /></span></div>
        <strong className="metric-number">{pricedCount}</strong>
      </section>
      <section className="metric">
        <div className="metric-head"><h2>Below Standard Rate</h2><span className="metric-icon tone-blue"><ArrowDownRight size={16} /></span></div>
        <strong className="metric-number">{belowStandardCount}</strong>
      </section>
      <section className="metric">
        <div className="metric-head"><h2>Rate Changed</h2><span className="metric-icon tone-blue"><BadgeIndianRupee size={16} /></span></div>
        <strong className="metric-number">{changedCount}</strong>
      </section>
    </div>
  )
}

export function ProductRatesView({ rows, customerFilter }: {
  rows: ProductRateSummary[]
  customerFilter: string
}) {
  const { state, repository, commit, date } = useDemo()
  const [editing, setEditing] = useState<ProductRateSummary>()
  const [historyRow, setHistoryRow] = useState<ProductRateSummary>()
  const [standardRate, setStandardRate] = useState("")
  const [mrpRate, setMrpRate] = useState("")
  const [feedback, setFeedback] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  function openEditor(row: ProductRateSummary) {
    setEditing(row)
    setStandardRate(formatPaiseInput(row.standardRatePaise))
    setMrpRate(formatPaiseInput(row.mrpPaise))
    setFeedback("")
    setError("")
  }

  async function saveRates(row: ProductRateSummary) {
    setBusy(true)
    setError("")
    try {
      const standardRatePaise = parseRupeesToPaise(standardRate, "Standard rate")
      const mrpPaise = parseRupeesToPaise(mrpRate, "MRP")
      const categoryId = state.categories.some(cat => cat.id === row.product.categoryId)
        ? row.product.categoryId
        : unclassifiedCategory.id
      commit(await repository.saveProduct(row.product.id, categoryId, row.product.nature, {
        standardRatePaise,
        mrpPaise,
      }))
      setFeedback(`Updated rates for ${row.product.name}.`)
      setEditing(undefined)
    } catch (problem) {
      setError(messageOf(problem))
    } finally {
      setBusy(false)
    }
  }

  const columns: ColumnDef<ProductRateSummary>[] = [
    {
      header: "Product Name",
      accessorFn: row => row.product.name,
      cell: ({ row }) => (
        <div className="rate-cell-stack">
          <Link className="table-link" to={productUrl(row.original.product.id, customerFilter)}>
            {row.original.product.name}
          </Link>
          <small>{row.original.category.name}{row.original.product.unit ? ` · ${row.original.product.unit}` : ""}</small>
        </div>
      ),
    },
    {
      header: "Standard Rate",
      accessorFn: row => row.standardRatePaise ?? -1,
      cell: ({ row }) => row.original.standardRatePaise !== null
        ? inr(row.original.standardRatePaise)
        : <span className="muted-cell">—</span>,
    },
    {
      header: "MRP",
      accessorFn: row => row.mrpPaise ?? -1,
      cell: ({ row }) => row.original.mrpPaise !== null
        ? (
          <div className="rate-cell-stack">
            <span>{inr(row.original.mrpPaise)}</span>
            {row.original.discountVsMrpPct !== null && row.original.discountVsMrpPct > 0 && (
              <small>{row.original.discountVsMrpPct.toFixed(1)}% off</small>
            )}
          </div>
        )
        : <span className="muted-cell">—</span>,
    },
    {
      header: "Last Billed Rate",
      accessorFn: row => row.latestRatePaise ?? -1,
      cell: ({ row }) => row.original.latestRatePaise !== null
        ? (
          <div className="rate-cell-stack">
            <strong>{inr(row.original.latestRatePaise)}</strong>
            <small>{date(row.original.latestDate)}</small>
          </div>
        )
        : <span className="muted-cell">No billed rate</span>,
    },
    {
      header: "Min / Max Rate",
      accessorFn: row => row.minRatePaise ?? -1,
      cell: ({ row }) => {
        const { minRatePaise, maxRatePaise, rateChanged } = row.original
        if (minRatePaise === null || maxRatePaise === null) return <span className="muted-cell">—</span>
        if (!rateChanged) return <span>{inr(minRatePaise)}</span>
        return (
          <div className="rate-cell-stack">
            <span>{inr(minRatePaise)} – {inr(maxRatePaise)}</span>
            <small>{row.original.billedLines} lines · {row.original.customerCount} {row.original.customerCount === 1 ? "customer" : "customers"}</small>
          </div>
        )
      },
    },
    {
      header: "Avg Rate",
      accessorFn: row => row.avgRatePaise ?? -1,
      cell: ({ row }) => row.original.avgRatePaise !== null
        ? inr(row.original.avgRatePaise)
        : <span className="muted-cell">—</span>,
    },
    {
      header: "vs Standard",
      accessorFn: row => row.varianceVsStandardPaise ?? Number.NEGATIVE_INFINITY,
      cell: ({ row }) => (
        <VarianceBadge
          diffPaise={row.original.varianceVsStandardPaise}
          pct={row.original.varianceVsStandardPct}
        />
      ),
    },
    {
      header: "Action",
      id: "actions",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="rate-actions">
          {row.original.history.length > 0 && (
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label={`View rate history for ${row.original.product.name}`}
              title="View rate history"
              onClick={() => setHistoryRow(row.original)}
            >
              <History size={15} />
            </Button>
          )}
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={`Edit rates for ${row.original.product.name}`}
            title="Edit standard rate & MRP"
            onClick={() => openEditor(row.original)}
          >
            <Pencil size={15} />
          </Button>
        </div>
      ),
    },
  ]

  const historyColumns: ColumnDef<ProductTransaction>[] = [
    { header: "Bill Date", accessorKey: "date", cell: ({ row }) => date(row.original.date) },
    { header: "Bill No", accessorFn: row => row.item.invoiceBillNo },
    {
      header: "Customer",
      accessorFn: row => row.customer.name,
      cell: ({ row }) => (
        <Link className="table-link" to={"/customers/" + row.original.customer.id + "?tab=products"}>
          {row.original.customer.name}
        </Link>
      ),
    },
    {
      header: "Qty",
      accessorFn: row => row.item.quantity,
      cell: ({ row }) => quantityLabel(row.original.item.quantity, row.original.product),
    },
    { header: "Billed Rate", accessorFn: row => row.item.ratePaise, cell: ({ row }) => inr(row.original.item.ratePaise) },
    { header: "Amount", accessorFn: row => row.item.amountPaise, cell: ({ row }) => inr(row.original.item.amountPaise) },
    {
      header: "vs Standard",
      accessorFn: row => {
        const ref = historyRow?.standardRatePaise
        return ref != null ? row.item.ratePaise - ref : Number.NEGATIVE_INFINITY
      },
      cell: ({ row }) => {
        const variance = rateVariance(row.original.item.ratePaise, historyRow?.standardRatePaise)
        return <VarianceBadge diffPaise={variance.differencePaise} pct={variance.percentage} />
      },
    },
  ]

  return <>
    {feedback && <p className="feedback success" role="status">{feedback}</p>}

    <Panel
      title="Product rates"
      description="Compares editable Standard Rate and MRP with verified billed rates in the selected period. Average rate is quantity-weighted."
    >
      <DataTable
        data={rows}
        columns={columns}
        caption="Product rates"
        tableClassName="product-rates-table product-sticky"
        emptyDetail="No products match the selected rate filters."
      />
    </Panel>

    <Dialog open={Boolean(editing)} onOpenChange={open => { if (!open && !busy) setEditing(undefined) }}>
      {editing && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit rates — {editing.product.name}</DialogTitle>
            <DialogDescription>
              Set the master Standard Selling Rate and MRP. Leave a field blank to clear it.
              {editing.latestRatePaise !== null && ` Last billed at ${inr(editing.latestRatePaise)} on ${date(editing.latestDate)}.`}
            </DialogDescription>
          </DialogHeader>
          <form className="form-grid" onSubmit={event => { event.preventDefault(); void saveRates(editing) }}>
            <Field label="Standard rate (₹)">
              <input
                className="control"
                inputMode="decimal"
                placeholder="e.g. 145.00"
                value={standardRate}
                onChange={event => setStandardRate(event.target.value)}
              />
            </Field>
            <Field label="MRP (₹)">
              <input
                className="control"
                inputMode="decimal"
                placeholder="e.g. 180.00"
                value={mrpRate}
                onChange={event => setMrpRate(event.target.value)}
              />
            </Field>
            {error && <p className="feedback error" role="alert">{error}</p>}
            <div className="inline-actions">
              <Button variant="outline" type="button" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</Button>
              <Button type="submit" disabled={busy}>Save rates</Button>
            </div>
          </form>
        </DialogContent>
      )}
    </Dialog>

    <Dialog open={Boolean(historyRow)} onOpenChange={open => { if (!open) setHistoryRow(undefined) }}>
      {historyRow && (
        <DialogContent className="rate-history-dialog">
          <DialogHeader>
            <DialogTitle>Rate history — {historyRow.product.name}</DialogTitle>
            <DialogDescription>
              {historyRow.standardRatePaise !== null ? `Standard ${inr(historyRow.standardRatePaise)}` : "Standard rate not set"}
              {" · "}
              {historyRow.mrpPaise !== null ? `MRP ${inr(historyRow.mrpPaise)}` : "MRP not set"}
              {" · "}
              {historyRow.history.length} verified bill {historyRow.history.length === 1 ? "line" : "lines"}
            </DialogDescription>
          </DialogHeader>
          <DataTable
            data={historyRow.history}
            columns={historyColumns}
            caption={`Rate history for ${historyRow.product.name}`}
            pageSize={8}
            emptyDetail="No verified bill lines found."
          />
        </DialogContent>
      )}
    </Dialog>
  </>
}
