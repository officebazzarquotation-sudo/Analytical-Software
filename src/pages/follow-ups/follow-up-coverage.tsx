import { useMemo, useState } from "react"
import { Database } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { Button } from "@/components/ui/button"
import { DataFreshness } from "@/components/data-freshness"
import { daysBetween, financialYear, fyLabel, kolkataDate } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { ImportRecord } from "@/domain/types"

function importDate(record?: ImportRecord) {
  if (!record?.importedAt) return null
  // Normalize PostgreSQL timestamptz text ("2026-12-21 07:39:31.576+00") to strict ISO-8601
  const normalized = record.importedAt
    .trim()
    .replace(" ", "T")
    .replace(/([+-]\d{2})$/, "$1:00")
  const value = new Date(normalized)
  return Number.isNaN(value.valueOf()) ? null : kolkataDate(value)
}

export function FollowUpCoverage() {
  const { state, today, date, overview } = useDemo()
  const [open, setOpen] = useState(false)
  const { coverage, coverageStart, imports } = state
  const invoiceImport = imports.find(run => run.reportType === "invoice")
  const itemImport = imports.find(run => run.reportType === "items")
  const latest = imports.find(run => run.reportType === "invoice" || run.reportType === "items")
  const now = !coverage.items || coverage.invoice < coverage.items ? coverage.invoice : coverage.items
  const stale = !now || daysBetween(now, today) > purchaseRules.freshnessDays
  const historyGap = state.mode === "live" && Boolean(coverageStart?.invoice)
  const invoiceStats = useMemo(() => {
    let minDate = ""
    let maxDate = ""
    const years = new Set<number>()
    const customersWithInvoices = new Set<string>()
    for (const inv of state.invoices) {
      const d = inv.source.billDate
      if (!d) continue
      if (!minDate || d < minDate) minDate = d
      if (!maxDate || d > maxDate) maxDate = d
      years.add(financialYear(d))
      customersWithInvoices.add(inv.customerId)
    }
    return {
      minDate,
      maxDate,
      years: [...years].sort(),
      customersWithInvoices: customersWithInvoices.size,
      withoutInvoices: Math.max(0, state.customers.length - customersWithInvoices.size),
    }
  }, [state.invoices, state.customers.length])
  const missingItems = useMemo(() => {
    const verified = new Set(overview.flatMap(row => row.transactions.map(line => line.item.invoiceBillNo)))
    return state.invoices.some(invoice => invoice.source.billDate <= today && !verified.has(invoice.source.billNo))
  }, [overview, state.invoices, today])
  const limited = !coverage.invoice || !coverage.items || missingItems || historyGap
  const gaps = useMemo(() => (["invoice", "items"] as const).flatMap(type => {
    const ranges = imports.filter(run => run.reportType === type).flatMap(run =>
      run.workbook?.ranges ?? (run.reportedFrom && run.reportedTo ? [{ from: run.reportedFrom, to: run.reportedTo }] : []))
    if (coverageStart?.[type] && coverage[type]) ranges.push({ from: coverageStart[type], to: coverage[type] })
    ranges.sort((a, b) => a.from.localeCompare(b.from))
    let end = ""
    return ranges.flatMap(range => {
      const gap = end && daysBetween(end, range.from) > 1 ? { type, after: end, before: range.from } : null
      if (range.to > end) end = range.to
      return gap ? [gap] : []
    })
  }), [coverage, coverageStart, imports])
  const status = [stale ? "Out of date" : "", limited || gaps.length ? "Partial history" : ""].filter(Boolean).join(" · ") || "Coverage current"

  return <section className={"follow-up-coverage-compact" + (stale || limited || gaps.length ? " coverage-limited" : "")} aria-label="Data Coverage">
    <div className="coverage-line">
      <Database size={16} aria-hidden="true" /><strong>Data Coverage</strong><span>{status}</span>
      {invoiceStats.minDate && <small className="coverage-range">Invoices: {date(invoiceStats.minDate)} – {date(invoiceStats.maxDate)}</small>}
      <small>Latest import {importDate(latest) ? date(importDate(latest)) : "—"}</small>
      <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls="follow-up-coverage-details" onClick={() => setOpen(!open)}>
        {open ? "Hide Details" : "View Details"}
      </Button>
    </div>
    {open && <div id="follow-up-coverage-details">
      <DataFreshness />
      <dl className="invoice-fields">
        <div><dt>Latest Invoice Report import</dt><dd>{importDate(invoiceImport) ? date(importDate(invoiceImport)) : "—"}</dd></div>
        <div><dt>Latest Itemwise Detail import</dt><dd>{importDate(itemImport) ? date(importDate(itemImport)) : "—"}</dd></div>
        <div><dt>Financial years recorded</dt><dd>{invoiceStats.years.length ? invoiceStats.years.map(fyLabel).join(", ") : "—"}</dd></div>
        <div><dt>Customers with / without invoices</dt><dd>{invoiceStats.customersWithInvoices.toLocaleString("en-IN")} / {invoiceStats.withoutInvoices.toLocaleString("en-IN")}</dd></div>
      </dl>
      {historyGap && <p className="cell-note">Invoice coverage confirmation starts from {date(coverageStart?.invoice ?? null)}. Earlier purchases are included under Customer Reactivation (not hidden), and contacts without recorded invoices require verification before prospect outreach.</p>}
      {(!coverage.items || missingItems) && <p className="cell-note">Some invoices have no verified itemwise details yet. Product-level estimates use verified item evidence only.</p>}
      {!!gaps.length && <details><summary>Gaps between recorded report periods ({gaps.length})</summary>
        <ul>{gaps.map(gap => <li key={gap.type + gap.after}>{gap.type === "invoice" ? "Invoices" : "Item detail"} between {date(gap.after)} and {date(gap.before)}</li>)}</ul>
      </details>}
    </div>}
  </section>
}
