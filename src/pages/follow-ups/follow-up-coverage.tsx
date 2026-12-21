import { useMemo, useState } from "react"
import { Database } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { Button } from "@/components/ui/button"
import { DataFreshness } from "@/components/data-freshness"
import { daysBetween, kolkataDate } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { ImportRecord } from "@/domain/types"

function importDate(record?: ImportRecord) {
  if (!record) return null
  const value = new Date(record.importedAt)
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
  const stale = daysBetween(now, today) > purchaseRules.freshnessDays
  const historyGap = state.mode === "live" && coverageStart?.invoice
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
  const status = [stale ? "Out of date" : "", limited || gaps.length ? "Incomplete coverage" : ""].filter(Boolean).join(" · ") || "Coverage current"

  return <section className={"follow-up-coverage-compact" + (stale || limited || gaps.length ? " coverage-limited" : "")} aria-label="Data Coverage">
    <div className="coverage-line">
      <Database size={16} aria-hidden="true" /><strong>Data Coverage</strong><span>{status}</span>
      <small>Latest successful import {importDate(latest) ? date(importDate(latest)) : "—"}</small>
      <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls="follow-up-coverage-details" onClick={() => setOpen(!open)}>
        {open ? "Hide Details" : "View Details"}
      </Button>
    </div>
    {open && <div id="follow-up-coverage-details">
      <DataFreshness />
      <dl className="invoice-fields">
        <div><dt>Latest Invoice Report import</dt><dd>{date(importDate(invoiceImport))}</dd></div>
        <div><dt>Latest Partywise/Itemwise Detail Report import</dt><dd>{date(importDate(itemImport))}</dd></div>
      </dl>
      {historyGap && <p>Invoice history before {date(historyGap)} is incomplete. Earlier purchases alone do not trigger overdue tasks.</p>}
      {(!coverage.items || missingItems) && <p>Some invoices have no verified item details. Purchasing estimates use verified item evidence where available.</p>}
      {!!gaps.length && <details><summary>Gaps between recorded report periods ({gaps.length})</summary>
        <ul>{gaps.map(gap => <li key={gap.type + gap.after}>{gap.type === "invoice" ? "Invoices" : "Item detail"} between {date(gap.after)} and {date(gap.before)}</li>)}</ul>
      </details>}
    </div>}
  </section>
}
