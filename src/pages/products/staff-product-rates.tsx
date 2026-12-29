import { useEffect, useMemo, useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { ArrowDownRight, ArrowUpRight, BadgeIndianRupee, History, ReceiptText, RotateCcw, Tag } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, PageHeader, Panel, SearchField, Select } from "@/components/common"
import { PeriodFilter } from "@/components/filters/period-filter"
import { DataTable } from "@/components/tables/data-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { defaultPeriod, periodBounds } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { rateVariance } from "@/domain/products/rates"
import {
  fetchProductRateHistoryApi,
  fetchProductRatesApi,
  type ProductRateHistoryRecord,
  type ProductRateRecord,
} from "@/repositories/neon-repository"
import { RATE_FILTERS, type RateFilter } from "./product-rates"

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

export function StaffProductRatesPage() {
  const { state, period, setPeriod, date } = useDemo()
  const range = periodBounds(period)
  const [rows, setRows] = useState<ProductRateRecord[]>([])
  const [coverageStart, setCoverageStart] = useState<string | null>(null)
  const [coveredThrough, setCoveredThrough] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const [search, setSearch] = useState("")
  const [category, setCategory] = useState("")
  const [rateFilter, setRateFilter] = useState<RateFilter>("")

  const [historyTarget, setHistoryTarget] = useState<ProductRateRecord>()
  const [historyEntries, setHistoryEntries] = useState<ProductRateHistoryRecord[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState("")

  const syncRevision = (state as { syncRevision?: string }).syncRevision
  useEffect(() => {
    let active = true
    setLoading(true)
    setError("")
    void fetchProductRatesApi(range.from, range.to)
      .then(result => {
        if (!active) return
        setRows(result.rows)
        setCoverageStart(result.coverageStart)
        setCoveredThrough(result.coveredThrough)
      })
      .catch(problem => { if (active) setError(messageOf(problem)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [range.from, range.to, syncRevision])

  async function openHistory(row: ProductRateRecord) {
    setHistoryTarget(row)
    setHistoryEntries([])
    setHistoryError("")
    setHistoryLoading(true)
    try {
      const result = await fetchProductRateHistoryApi(row.productId, range.from, range.to)
      setHistoryEntries(result.entries)
    } catch (problem) {
      setHistoryError(messageOf(problem))
    } finally {
      setHistoryLoading(false)
    }
  }

  const categories = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of rows) map.set(row.categoryId, row.categoryName)
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [rows])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter(row => {
      if (category && row.categoryId !== category) return false
      if (q && !row.name.toLowerCase().includes(q) && !row.categoryName.toLowerCase().includes(q)) return false
      if (rateFilter === "billed") return row.latestRatePaise !== null
      if (rateFilter === "configured") return row.standardRatePaise !== null || row.mrpPaise !== null
      if (rateFilter === "missing") return row.standardRatePaise === null
      if (rateFilter === "below") return row.varianceVsStandardPaise !== null && row.varianceVsStandardPaise < 0
      if (rateFilter === "changed") return row.rateChanged
      return true
    })
  }, [rows, category, search, rateFilter])

  const billedCount = rows.filter(row => row.latestRatePaise !== null).length
  const pricedCount = rows.filter(row => row.standardRatePaise !== null || row.mrpPaise !== null).length
  const belowStandardCount = rows.filter(row => row.varianceVsStandardPaise !== null && row.varianceVsStandardPaise < 0).length
  const changedCount = rows.filter(row => row.rateChanged).length
  const hasFilters = Boolean(search || category || rateFilter || period.month || period.from || period.to || period.year !== state.settings.financialYear)

  function clearFilters() {
    setSearch("")
    setCategory("")
    setRateFilter("")
    setPeriod(defaultPeriod(state.settings.financialYear))
  }

  const columns: ColumnDef<ProductRateRecord>[] = [
    {
      header: "Product Name",
      accessorKey: "name",
      cell: ({ row }) => (
        <div className="rate-cell-stack">
          <strong>{row.original.name}</strong>
          <small>{row.original.categoryName}{row.original.unit ? ` · ${row.original.unit}` : ""}</small>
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
        const { minRatePaise, maxRatePaise, rateChanged, billedLines, customerCount } = row.original
        if (minRatePaise === null || maxRatePaise === null) return <span className="muted-cell">—</span>
        if (!rateChanged) return <span>{inr(minRatePaise)}</span>
        return (
          <div className="rate-cell-stack">
            <span>{inr(minRatePaise)} – {inr(maxRatePaise)}</span>
            <small>{billedLines} lines · {customerCount} {customerCount === 1 ? "customer" : "customers"}</small>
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
      header: "History",
      id: "history",
      enableSorting: false,
      cell: ({ row }) => row.original.billedLines > 0
        ? (
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={`View rate history for ${row.original.name}`}
            title="View billed rate history"
            onClick={() => void openHistory(row.original)}
          >
            <History size={15} />
          </Button>
        )
        : <span className="muted-cell">—</span>,
    },
  ]

  const historyColumns: ColumnDef<ProductRateHistoryRecord>[] = [
    { header: "Bill Date", accessorKey: "billDate", cell: ({ row }) => date(row.original.billDate) },
    { header: "Bill No", accessorKey: "billNo" },
    { header: "Customer", accessorKey: "customerName" },
    {
      header: "Qty",
      accessorKey: "quantity",
      cell: ({ row }) => row.original.quantity.toLocaleString("en-IN", { maximumFractionDigits: 12 }) +
        (row.original.unit ? ` ${row.original.unit}` : ""),
    },
    { header: "Billed Rate", accessorKey: "ratePaise", cell: ({ row }) => inr(row.original.ratePaise) },
    {
      header: "vs Standard",
      accessorFn: row => {
        const ref = historyTarget?.standardRatePaise
        return ref != null ? row.ratePaise - ref : Number.NEGATIVE_INFINITY
      },
      cell: ({ row }) => {
        const variance = rateVariance(row.original.ratePaise, historyTarget?.standardRatePaise)
        return <VarianceBadge diffPaise={variance.differencePaise} pct={variance.percentage} />
      },
    },
  ]

  return (
    <div className="product-page">
      <PageHeader
        title="Product Rates"
        description="View-only reference for Standard Rate, MRP, and verified billed rates for customer quotations and follow-ups."
      />

      <div className="metric-grid product-metrics rate-metrics">
        <section className="metric">
          <div className="metric-head"><h2>With Billed Rates</h2><span className="metric-icon tone-blue"><ReceiptText size={16} /></span></div>
          <strong className="metric-number">{loading ? "—" : billedCount}</strong>
        </section>
        <section className="metric">
          <div className="metric-head"><h2>Standard / MRP Set</h2><span className="metric-icon tone-blue"><Tag size={16} /></span></div>
          <strong className="metric-number">{loading ? "—" : pricedCount}</strong>
        </section>
        <section className="metric">
          <div className="metric-head"><h2>Below Standard Rate</h2><span className="metric-icon tone-blue"><ArrowDownRight size={16} /></span></div>
          <strong className="metric-number">{loading ? "—" : belowStandardCount}</strong>
        </section>
        <section className="metric">
          <div className="metric-head"><h2>Rate Changed</h2><span className="metric-icon tone-blue"><BadgeIndianRupee size={16} /></span></div>
          <strong className="metric-number">{loading ? "—" : changedCount}</strong>
        </section>
      </div>

      <div className="filter-panel report-filters">
        <PeriodFilter hideReset />
        <div className="secondary-filters">
          <Field label="Product category">
            <Select value={category} onChange={event => setCategory(event.target.value)}>
              <option value="">All categories</option>
              {categories.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </Select>
          </Field>
          <Field label="Product">
            <SearchField label="Search products" value={search} onChange={setSearch} />
          </Field>
          <Field label="Rate status">
            <Select value={rateFilter} onChange={event => setRateFilter(event.target.value as RateFilter)}>
              {RATE_FILTERS.map(([id, label]) => <option key={id || "all"} value={id}>{label}</option>)}
            </Select>
          </Field>
          <Button variant="ghost" className="filter-reset" disabled={!hasFilters} onClick={clearFilters}>
            <RotateCcw /> Clear Filters
          </Button>
        </div>
      </div>

      {coverageStart && coveredThrough && (
        <p className="feedback info" role="status">
          Verified itemwise rate coverage: {date(coverageStart)} to {date(coveredThrough)}. Rates are read-only for Staff accounts.
        </p>
      )}
      {error && <p className="feedback error" role="alert">{error}</p>}

      <Panel
        title="Product rates"
        description={loading ? "Loading live rates…" : `${filtered.length} matching products · Average rate is quantity-weighted.`}
      >
        <DataTable
          data={filtered}
          columns={columns}
          caption="Product rates"
          tableClassName="product-rates-table product-sticky"
          emptyDetail={loading ? "Loading product rates…" : "No products match the selected rate filters."}
        />
      </Panel>

      <Dialog open={Boolean(historyTarget)} onOpenChange={open => { if (!open) setHistoryTarget(undefined) }}>
        {historyTarget && (
          <DialogContent className="rate-history-dialog">
            <DialogHeader>
              <DialogTitle>Rate history — {historyTarget.name}</DialogTitle>
              <DialogDescription>
                {historyTarget.standardRatePaise !== null ? `Standard ${inr(historyTarget.standardRatePaise)}` : "Standard rate not set"}
                {" · "}
                {historyTarget.mrpPaise !== null ? `MRP ${inr(historyTarget.mrpPaise)}` : "MRP not set"}
                {historyEntries.length > 0 && ` · Latest ${historyEntries.length} verified bill ${historyEntries.length === 1 ? "line" : "lines"}`}
              </DialogDescription>
            </DialogHeader>
            {historyError && <p className="feedback error" role="alert">{historyError}</p>}
            {historyLoading
              ? <p className="empty" role="status">Loading rate history…</p>
              : (
                <DataTable
                  data={historyEntries}
                  columns={historyColumns}
                  caption={`Rate history for ${historyTarget.name}`}
                  pageSize={8}
                  emptyDetail="No verified bill lines found in this period."
                />
              )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
