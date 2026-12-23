import { useMemo, useState } from "react"
import { BarChart3 } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { Field, Select } from "@/components/common"
import { addDays, financialYear } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { computeMarketingPerformance, type V2CustomerRecord } from "@/domain/follow-ups/v2"
import { FOLLOW_UP_PEOPLE } from "@/domain/types"

type PeriodMode = "today" | "yesterday" | "week" | "month" | "fy" | "custom"

export function MarketingPerformancePanel({ records }: { records: V2CustomerRecord[] }) {
  const { state, today, date } = useDemo()
  const [mode, setMode] = useState<PeriodMode>("month")
  const [customFrom, setCustomFrom] = useState(() => addDays(today, -30))
  const [customTo, setCustomTo] = useState(today)

  const bounds = useMemo(() => {
    if (mode === "today") return { from: today, to: today }
    if (mode === "yesterday") {
      const y = addDays(today, -1)
      return { from: y, to: y }
    }
    if (mode === "week") return { from: addDays(today, -6), to: today }
    if (mode === "month") return { from: today.slice(0, 7) + "-01", to: today }
    if (mode === "fy") {
      const fy = financialYear(today)
      return { from: `${fy}-04-01`, to: `${fy + 1}-03-31` }
    }
    return { from: customFrom || today, to: customTo || today }
  }, [mode, today, customFrom, customTo])

  const staffTargets = useMemo(() => {
    const map = new Map<string, number>()
    for (const m of state.staffMembers ?? []) {
      if (m.role === "staff" && m.dailyTaskTarget > 0) map.set(m.name.toLowerCase(), m.dailyTaskTarget)
    }
    return map
  }, [state.staffMembers])

  const marketers = useMemo(() => [...new Set<string>([
    ...(state.staffMembers ?? []).filter(m => m.role === "staff" && m.automationEnabled).map(m => m.name),
    ...FOLLOW_UP_PEOPLE,
    ...state.followUps.flatMap(e => e.followUpBy ? [e.followUpBy] : []),
    ...Object.values(state.customerMeta ?? {}).flatMap(m => m.assignedTo ? [m.assignedTo] : []),
  ])], [state.staffMembers, state.followUps, state.customerMeta])

  const summary = useMemo(
    () => computeMarketingPerformance(state, records, bounds.from, bounds.to, today, marketers),
    [state, records, bounds, today, marketers],
  )

  return <section className="panel v2-performance-panel" aria-label="Marketing Performance">
    <div className="v2-panel-head">
      <div className="inline-actions">
        <BarChart3 size={18} aria-hidden="true" />
        <div>
          <h2>Marketing Performance</h2>
          <small className="cell-note">Owner-only · {date(summary.from)} – {date(summary.to)} · Verified attribution only (invoices within 60 days after qualifying follow-up).</small>
        </div>
      </div>
      <div className="inline-actions v2-perf-filters">
        <Select aria-label="Performance period" value={mode} onChange={e => setMode(e.target.value as PeriodMode)}>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">This Week</option>
          <option value="month">This Month</option>
          <option value="fy">Financial Year</option>
          <option value="custom">Custom Date Range</option>
        </Select>
        {mode === "custom" && <>
          <Field label="From"><input type="date" className="control" value={customFrom} max={customTo || today} onChange={e => setCustomFrom(e.target.value)} /></Field>
          <Field label="To"><input type="date" className="control" value={customTo} min={customFrom} max={today} onChange={e => setCustomTo(e.target.value)} /></Field>
        </>}
      </div>
    </div>

    <div className="v2-perf-kpis">
      <div className="v2-kpi"><span>Total Contacted</span><strong>{summary.totalCustomersContacted}</strong></div>
      <div className="v2-kpi"><span>Unique Customers</span><strong>{summary.uniqueCustomersContacted}</strong></div>
      <div className="v2-kpi"><span>Follow-up Attempts</span><strong>{summary.totalAttempts}</strong></div>
      <div className="v2-kpi"><span>Pending / Overdue CB</span><strong>{summary.pendingCallbacks} / {summary.overdueCallbacks}</strong></div>
      <div className="v2-kpi"><span>Requirements</span><strong>{summary.requirementsReceived}</strong></div>
      <div className="v2-kpi"><span>Quotations Req / Sent</span><strong>{summary.quotationsRequested} / {summary.quotationsSent}</strong></div>
      <div className="v2-kpi"><span>Orders Confirmed</span><strong>{summary.ordersConfirmed}</strong></div>
      <div className="v2-kpi"><span>Complaints Rec / Res</span><strong>{summary.complaintsReceived} / {summary.complaintsResolved}</strong></div>
      <div className="v2-kpi"><span>Reactivated</span><strong>{summary.customersReactivated}</strong></div>
      <div className="v2-kpi"><span>Repeat / New Conv.</span><strong>{summary.repeatConverted} / {summary.newConverted}</strong></div>
      <div className="v2-kpi"><span>Conversion Rate</span><strong>{summary.conversionRate}%</strong></div>
      <div className="v2-kpi v2-kpi-accent"><span>Verified Revenue</span><strong>{inr(summary.verifiedRevenuePaise)}</strong></div>
    </div>

    <div className="table-scroll">
      <table className="data-table v2-perf-table">
        <thead>
          <tr>
            <th>Marketing Person</th>
            <th>Attempts</th>
            <th>Unique</th>
            <th>Target ({summary.dailyTarget})</th>
            <th>Req</th>
            <th>Quotes (R/S)</th>
            <th>Orders</th>
            <th>Complaints (R/S)</th>
            <th>Reactivated</th>
            <th>Repeat / New</th>
            <th>Verified Sales</th>
          </tr>
        </thead>
        <tbody>
          {summary.byMarketer.map(row => {
            const target = staffTargets.get(row.person.toLowerCase()) ?? summary.dailyTarget
            const pct = target > 0 ? Math.min(100, Math.round((row.uniqueCustomers / target) * 100)) : 0
            return <tr key={row.person}>
              <td><strong>{row.person}</strong></td>
              <td>{row.attempts}</td>
              <td>{row.uniqueCustomers}</td>
              <td>
                <div className="v2-mini-bar" title={`${row.uniqueCustomers} / ${target} (${pct}%)`}>
                  <div style={{ width: `${pct}%` }} />
                </div>
                <small className="cell-note">{row.uniqueCustomers}/{target} ({pct}%)</small>
              </td>
            <td>{row.requirements}</td>
            <td>{row.quotationsRequested} / {row.quotationsSent}</td>
            <td>{row.ordersConfirmed}</td>
            <td>{row.complaintsReceived} / {row.complaintsResolved}</td>
            <td>{row.reactivated}</td>
            <td>{row.repeatConverted} / {row.newConverted}</td>
            <td>{inr(row.verifiedRevenuePaise)}</td>
          </tr>
          })}
        </tbody>
      </table>
    </div>
  </section>
}
