import { useMemo, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  Activity,
  AlarmClock,
  BarChart3,
  CalendarClock,
  CalendarDays,
  CircleCheck,
  ClipboardList,
  Mail,
  MessageSquare,
  MessageSquareWarning,
  Phone,
  PhoneCall,
  Users,
} from "lucide-react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, Select } from "@/components/common"
import { addDays, financialYear } from "@/domain/dates"
import { calculateAmounts, inr } from "@/domain/financial/invoices"
import {
  buildFollowUpV2Records,
  CUSTOMER_SEGMENTS,
  effectiveCoverageDate,
  LAST_PURCHASE_BUCKETS,
  lastPurchaseBucket,
  mapLegacyResponseToOutcome,
  type CustomerSegment,
  type LastPurchaseBucketKey,
} from "@/domain/follow-ups/v2"
import { eventCommunicationMethods } from "@/domain/types"
import { FollowUpCoverage } from "./follow-up-coverage"

type PeriodMode = "today" | "yesterday" | "week" | "month" | "fy" | "custom"

export function FollowUpDashboard() {
  const { state, overview, today, date, authUser } = useDemo()
  const navigate = useNavigate()
  const isOwner = authUser?.role !== "staff"
  const isIndividualStaff = authUser?.role === "staff" && authUser.id !== "staff" && authUser.email.toLowerCase() !== "staff"

  const [periodMode, setPeriodMode] = useState<PeriodMode>("month")
  const [customFrom, setCustomFrom] = useState(() => addDays(today, -30))
  const [customTo, setCustomTo] = useState(today)

  const records = useMemo(
    () => buildFollowUpV2Records(state, overview, today, { includeFinancialWeight: isOwner }),
    [state, overview, today, isOwner],
  )
  const recordMap = useMemo(() => new Map(records.map(r => [r.customerId, r])), [records])

  const bounds = useMemo(() => {
    if (periodMode === "today") return { from: today, to: today }
    if (periodMode === "yesterday") {
      const y = addDays(today, -1)
      return { from: y, to: y }
    }
    if (periodMode === "week") return { from: addDays(today, -6), to: today }
    if (periodMode === "month") return { from: today.slice(0, 7) + "-01", to: today }
    if (periodMode === "fy") {
      const fy = financialYear(today)
      return { from: `${fy}-04-01`, to: `${fy + 1}-03-31` }
    }
    return { from: customFrom || today, to: customTo || today }
  }, [periodMode, today, customFrom, customTo])

  // A. Actionable Follow-up Overview counts
  const actionable = useMemo(() => records.filter(r => r.actionable), [records])
  const completedTodayCount = useMemo(() => {
    const set = new Set<string>()
    for (const ev of state.followUps) {
      if (ev.contactDate === today && ev.status === "Completed") set.add(ev.customerId + ":" + (ev.taskId ?? ev.id))
    }
    return set.size
  }, [state.followUps, today])

  const overviewCards = useMemo(() => [
    { title: "All Customers", count: records.length, icon: Users, to: "/follow-ups?tab=all&scope=all" },
    { title: "To Contact", count: actionable.filter(r => r.tab === "to-contact").length, icon: PhoneCall, to: "/follow-ups?tab=to-contact" },
    { title: "Due Today", count: actionable.filter(r => r.callbackTiming === "today").length, icon: CalendarClock, to: "/follow-ups?tab=all&callback=today" },
    { title: "Overdue Callbacks", count: actionable.filter(r => r.callbackTiming === "overdue").length, icon: AlarmClock, to: "/follow-ups?tab=all&callback=overdue" },
    { title: "In Progress", count: actionable.filter(r => r.tab === "in-progress").length, icon: Activity, to: "/follow-ups?tab=in-progress" },
    { title: "Quotation & Order", count: actionable.filter(r => r.tab === "quotation-order").length, icon: ClipboardList, to: "/follow-ups?tab=quotation-order" },
    { title: "Complaint", count: actionable.filter(r => r.tab === "complaint").length, icon: MessageSquareWarning, to: "/follow-ups?tab=complaint" },
    { title: "Scheduled", count: actionable.filter(r => r.tab === "scheduled").length, icon: CalendarDays, to: "/follow-ups?tab=scheduled" },
    { title: "Completed Today", count: completedTodayCount, icon: CircleCheck, to: "/follow-ups?tab=completed&today=1" },
  ], [records.length, actionable, completedTodayCount])

  // B. Customer Segments (totals over entire customer DB — separate from actionable queues!)
  const segmentCounts = useMemo(() => {
    const counts: Record<CustomerSegment, number> = {
      "current-fy-overdue": 0,
      reactivation: 0,
      "repeat-dev": 0,
      "new-business": 0,
      "grace-period": 0,
      active: 0,
    }
    for (const r of records) counts[r.segment]++
    return counts
  }, [records])

  // B2. Last Purchase Buckets (excludes 0–30d; anchored to confirmed invoice coverage date)
  const bucketAsOf = useMemo(
    () => effectiveCoverageDate(state.coverage?.invoice, today),
    [state.coverage?.invoice, today],
  )
  const bucketStats = useMemo(() => {
    const map: Record<LastPurchaseBucketKey, { total: number; regular: number; repeat: number; uncontacted: number }> = {
      "1-2m": { total: 0, regular: 0, repeat: 0, uncontacted: 0 },
      "2-3m": { total: 0, regular: 0, repeat: 0, uncontacted: 0 },
      "3-4m": { total: 0, regular: 0, repeat: 0, uncontacted: 0 },
      "4-6m": { total: 0, regular: 0, repeat: 0, uncontacted: 0 },
      "6-12m": { total: 0, regular: 0, repeat: 0, uncontacted: 0 },
      "12m+": { total: 0, regular: 0, repeat: 0, uncontacted: 0 },
    }
    for (const r of records) {
      const key = lastPurchaseBucket(r.lastPurchaseDate, bucketAsOf)
      if (!key) continue
      const row = map[key]
      row.total++
      if (r.distinctPurchaseDates >= 3) row.regular++
      else row.repeat++
      if (!r.contactedEver) row.uncontacted++
    }
    return map
  }, [records, bucketAsOf])

  // C. Date-filtered communication events (strictly scoped to self for individual staff!)
  const eventsInRange = useMemo(() => {
    return state.followUps.filter(ev => {
      if (ev.contactDate < bounds.from || ev.contactDate > bounds.to) return false
      if (isIndividualStaff && authUser) {
        return ev.creditedUserId === authUser.id || ev.followUpBy?.toLowerCase() === authUser.name.toLowerCase()
      }
      return true
    })
  }, [state.followUps, bounds, isIndividualStaff, authUser])

  const invoicesByCustomer = useMemo(() => {
    if (!isOwner) return new Map<string, Array<{ billNo: string; billDate: string; netPaise: number }>>()
    const map = new Map<string, Array<{ billNo: string; billDate: string; netPaise: number }>>()
    for (const inv of state.invoices) {
      const arr = map.get(inv.customerId) ?? []
      arr.push({ billNo: inv.source.billNo, billDate: inv.source.billDate, netPaise: calculateAmounts(inv.source).net })
      map.set(inv.customerId, arr)
    }
    return map
  }, [state.invoices, isOwner])

  const perfRows = useMemo(() => {
    const map = new Map<string, {
      person: string
      customers: Set<string>
      attempts: number
      successful: number
      noResponse: number
      requirements: number
      quotationsReq: number
      quotationsSent: number
      ordersConfirmed: number
      complaintsRec: number
      complaintsRes: number
      reactivated: Set<string>
      verifiedRevenuePaise: number
    }>()
    const attributed = new Set<string>()
    const ensure = (name: string) => {
      let row = map.get(name)
      if (!row) {
        row = {
          person: name, customers: new Set(), attempts: 0, successful: 0, noResponse: 0,
          requirements: 0, quotationsReq: 0, quotationsSent: 0, ordersConfirmed: 0,
          complaintsRec: 0, complaintsRes: 0, reactivated: new Set(), verifiedRevenuePaise: 0,
        }
        map.set(name, row)
      }
      return row
    }

    // Seed dynamically from authenticated staff accounts (never hardcoded!)
    for (const m of state.staffMembers ?? []) {
      if (m.role === "staff" && m.id !== "staff" && m.email.toLowerCase() !== "staff") {
        if (!isIndividualStaff || (authUser && m.id === authUser.id)) ensure(m.name)
      }
    }

    for (const ev of eventsInRange) {
      const name = ev.followUpBy?.trim() || "Not recorded"
      const row = ensure(name)
      const outcome = ev.outcome ?? mapLegacyResponseToOutcome(ev.response)
      row.attempts++
      row.customers.add(ev.customerId)
      if (outcome === "No Response" || outcome === "Customer Busy") row.noResponse++
      else if (outcome !== "Not Contacted") row.successful++
      if (outcome === "Requirement Received") row.requirements++
      if (outcome === "Quotation Requested") row.quotationsReq++
      if (outcome === "Quotation Sent") row.quotationsSent++
      if (outcome === "Order Confirmed") row.ordersConfirmed++
      if (outcome === "Complaint Received") row.complaintsRec++
      if (outcome === "Complaint Resolved") row.complaintsRes++

      // Owner-only strict revenue attribution (invoices on/after contactDate within 60 days)
      if (isOwner) {
        const qual = outcome === "Order Confirmed" || outcome === "Order Expected" ||
          outcome === "Quotation Sent" || outcome === "Quotation Requested" || outcome === "Requirement Received"
        if (qual) {
          const end = addDays(ev.contactDate, 60)
          const invs = (invoicesByCustomer.get(ev.customerId) ?? []).filter(
            i => i.billDate >= ev.contactDate && i.billDate <= end && i.billDate <= today,
          )
          if (invs.length > 0) {
            for (const i of invs) {
              if (!attributed.has(i.billNo)) {
                attributed.add(i.billNo)
                row.verifiedRevenuePaise += i.netPaise
              }
            }
            const rec = recordMap.get(ev.customerId)
            if (ev.purchaseDate && financialYear(ev.purchaseDate) < financialYear(ev.contactDate) && rec) {
              row.reactivated.add(ev.customerId)
            }
          }
        }
      }
    }
    return [...map.values()].sort((a, b) => b.attempts - a.attempts || a.person.localeCompare(b.person))
  }, [eventsInRange, state.staffMembers, isIndividualStaff, authUser, isOwner, invoicesByCustomer, today, recordMap])

  // D. Communication Method Analysis
  const methodStats = useMemo(() => {
    const counts = { "Phone Call": 0, WhatsApp: 0, Email: 0 }
    for (const ev of eventsInRange) {
      for (const m of eventCommunicationMethods(ev)) {
        counts[m]++
      }
    }
    const total = counts["Phone Call"] + counts.WhatsApp + counts.Email
    return [
      { key: "Phone Call", label: "Mobile Call", count: counts["Phone Call"], pct: total ? Math.round((counts["Phone Call"] / total) * 100) : 0, icon: Phone },
      { key: "WhatsApp", label: "WhatsApp", count: counts.WhatsApp, pct: total ? Math.round((counts.WhatsApp / total) * 100) : 0, icon: MessageSquare },
      { key: "Email", label: "Email", count: counts.Email, pct: total ? Math.round((counts.Email / total) * 100) : 0, icon: Mail },
    ]
  }, [eventsInRange])

  // E. Follow-up Activity Trend chart
  const trendData = useMemo(() => {
    const byDate = new Map<string, number>()
    for (const ev of eventsInRange) {
      byDate.set(ev.contactDate, (byDate.get(ev.contactDate) ?? 0) + 1)
    }
    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([d, count]) => ({ date: d.slice(5), fullDate: d, attempts: count }))
  }, [eventsInRange])

  // F. Upcoming & Overdue Callbacks
  const upcomingCallbacks = useMemo(() => {
    return records
      .filter(r => r.callbackTiming !== "none" && r.nextDate)
      .sort((a, b) => (a.nextDate ?? "").localeCompare(b.nextDate ?? ""))
      .slice(0, 12)
  }, [records])

  return <>
    <PageHeader
      title="Follow-up Dashboard"
      description="Monitor customer retention, communication and marketing performance."
    />

    {/* G. Data Coverage */}
    <FollowUpCoverage />

    {/* A. Follow-up Overview */}
    <section className="fd-section" aria-label="Follow-up Overview">
      <div className="fd-section-head">
        <h2>Follow-up Overview</h2>
        <small className="cell-note">Current live actionable queues — click any card to open Follow-up Management.</small>
      </div>
      <div className="fd-overview-grid">
        {overviewCards.map(({ title, count, icon: Icon, to }) => (
          <button key={title} type="button" className="follow-up-summary-card" onClick={() => navigate(to)}>
            <Icon size={17} aria-hidden="true" />
            <span><span>{title}</span><strong>{count.toLocaleString("en-IN")}</strong></span>
          </button>
        ))}
      </div>
    </section>

    {/* B. Customer Segments */}
    <section className="v2-segments-strip" aria-label="Customer Segments">
      <div className="fd-section-head">
        <div className="v2-segments-label"><Users size={15} aria-hidden="true" /><strong>Customer Segments</strong></div>
        <small className="cell-note">Total database classifications (distinct from actionable follow-up counts).</small>
      </div>
      <div className="v2-segments-grid">
        {CUSTOMER_SEGMENTS.map(seg => (
          <button key={seg.key} type="button" className="v2-segment-card" title={seg.description}
            onClick={() => navigate(`/follow-ups?segment=${seg.key}&tab=all`)}>
            <span>{seg.label}</span>
            <strong>{segmentCounts[seg.key].toLocaleString("en-IN")}</strong>
          </button>
        ))}
        <button type="button" className="v2-segment-card" onClick={() => navigate("/follow-ups?tab=all&scope=all")}>
          <span>All Customers</span>
          <strong>{records.length.toLocaleString("en-IN")}</strong>
        </button>
      </div>
    </section>

    {/* B2. Last Purchase Buckets */}
    <section className="v2-segments-strip" aria-label="Last Purchase Buckets">
      <div className="fd-section-head">
        <div className="v2-segments-label"><CalendarDays size={15} aria-hidden="true" /><strong>Last Purchase Buckets</strong></div>
        <small className="cell-note">Based on confirmed invoice coverage through {date(bucketAsOf)} (excludes 0–30 days).</small>
      </div>
      <div className="v2-buckets-grid">
        {LAST_PURCHASE_BUCKETS.map(bucket => {
          const stat = bucketStats[bucket.key]
          return (
            <button
              key={bucket.key}
              type="button"
              className="v2-segment-card v2-bucket-card"
              title={`${bucket.hint} (${stat.regular} regular · ${stat.repeat} bought 1–2 times · ${stat.uncontacted} not contacted)`}
              onClick={() => navigate(`/follow-ups?bucket=${bucket.key}&tab=all&scope=all`)}
            >
              <span className="v2-bucket-title">
                <span>{bucket.label}</span>
                <small>{bucket.rangeLabel}</small>
              </span>
              <strong>{stat.total.toLocaleString("en-IN")}</strong>
              <small className="v2-bucket-sub">
                {stat.regular.toLocaleString("en-IN")} reg · {stat.repeat.toLocaleString("en-IN")} repeat
              </small>
            </button>
          )
        })}
      </div>
    </section>

    {/* Date filter strip for communication analytics */}
    <section className="fd-period-bar" aria-label="Communication date range">
      <div className="inline-actions">
        <BarChart3 size={16} aria-hidden="true" />
        <strong>Communication Activity</strong>
        <small className="cell-note">{date(bounds.from)} – {date(bounds.to)} (date-filtered metrics)</small>
      </div>
      <div className="inline-actions" style={{ flexWrap: "wrap" }}>
        <Select aria-label="Activity period" value={periodMode} onChange={e => setPeriodMode(e.target.value as PeriodMode)}>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">This Week</option>
          <option value="month">This Month</option>
          <option value="fy">Financial Year</option>
          <option value="custom">Custom Date Range</option>
        </Select>
        {periodMode === "custom" && <>
          <Field label="From"><input type="date" className="control" value={customFrom} max={customTo || today} onChange={e => setCustomFrom(e.target.value)} /></Field>
          <Field label="To"><input type="date" className="control" value={customTo} min={customFrom} max={today} onChange={e => setCustomTo(e.target.value)} /></Field>
        </>}
      </div>
    </section>

    {/* C. Marketing Performance */}
    <section className="panel fd-panel" aria-label="Marketing Performance">
      <div className="fd-section-head">
        <h2>{isOwner ? "Marketing Performance" : "My Communication Performance"}</h2>
        <small className="cell-note">
          {isOwner
            ? "Actual recorded communication per staff account. Verified sales revenue counts invoices within 60 days after qualifying follow-up."
            : "Your personal recorded communication summary for the selected date range."}
        </small>
      </div>
      <div className="table-scroll">
        <table className="data-table fd-perf-table">
          <thead>
            <tr>
              <th>Marketing Person</th>
              <th>Unique Customers</th>
              <th>Attempts</th>
              <th>Successful Contacts</th>
              <th>No Response</th>
              <th>Requirements</th>
              <th>Quotes (R / S)</th>
              <th>Orders</th>
              <th>Complaints (R / S)</th>
              <th>Reactivated</th>
              {isOwner && <th>Verified Sales</th>}
            </tr>
          </thead>
          <tbody>
            {perfRows.length === 0 ? (
              <tr><td colSpan={isOwner ? 11 : 10} className="cell-note">No communication recorded in this period.</td></tr>
            ) : perfRows.map(row => (
              <tr key={row.person}>
                <td><strong>{row.person}</strong></td>
                <td>{row.customers.size}</td>
                <td>{row.attempts}</td>
                <td>{row.successful}</td>
                <td>{row.noResponse}</td>
                <td>{row.requirements}</td>
                <td>{row.quotationsReq} / {row.quotationsSent}</td>
                <td>{row.ordersConfirmed}</td>
                <td>{row.complaintsRec} / {row.complaintsRes}</td>
                <td>{row.reactivated.size}</td>
                {isOwner && <td>{inr(row.verifiedRevenuePaise)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>

    {/* D & E. Communication Methods + Activity Trend */}
    <div className="fd-two-col">
      <section className="panel fd-panel" aria-label="Communication Method Analysis">
        <h2>Communication Methods</h2>
        <div className="fd-methods">
          {methodStats.map(({ key, label, count, pct, icon: Icon }) => (
            <div key={key} className="fd-method-row">
              <div className="inline-actions"><Icon size={15} aria-hidden="true" /><strong>{label}</strong></div>
              <div className="v2-mini-bar"><div style={{ width: `${pct}%` }} /></div>
              <span className="fd-method-count">{count} <small className="cell-note">({pct}%)</small></span>
            </div>
          ))}
        </div>
      </section>

      <section className="panel fd-panel" aria-label="Follow-up Activity Trend">
        <h2>Follow-up Activity Trend</h2>
        {trendData.length === 0 ? (
          <p className="cell-note" style={{ paddingBlock: 24 }}>No follow-up activity recorded in this date range yet.</p>
        ) : (
          <div style={{ width: "100%", height: 210 }}>
            <ResponsiveContainer>
              <BarChart data={trendData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                <Tooltip contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="attempts" name="Follow-ups" fill="var(--primary)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </div>

    {/* F. Upcoming & Overdue Follow-ups */}
    <section className="panel fd-panel" aria-label="Upcoming Follow-ups">
      <div className="fd-section-head">
        <h2>Upcoming &amp; Overdue Callbacks</h2>
        <Link className="text-link" to="/follow-ups?tab=scheduled">View all scheduled →</Link>
      </div>
      {upcomingCallbacks.length === 0 ? (
        <p className="cell-note">No scheduled callbacks yet. Schedule callbacks from Follow-up Management.</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Follow-up Reason</th>
                <th>Last Contacted By</th>
                <th>Scheduled Date</th>
                <th>Next Action</th>
              </tr>
            </thead>
            <tbody>
              {upcomingCallbacks.map(rec => (
                <tr key={rec.customerId}>
                  <td>
                    <Link className="table-link" to={`/follow-ups?tab=all&customer=${encodeURIComponent(rec.customerId)}`}>
                      {rec.account.customer.name}
                    </Link>
                  </td>
                  <td>{rec.primaryReasonLabel}</td>
                  <td>{rec.latestEvent?.followUpBy ?? "—"}</td>
                  <td>
                    <span className={rec.callbackTiming !== "upcoming" ? "callback-flag" : undefined}>
                      {rec.callbackTiming === "overdue" ? "Overdue · " : rec.callbackTiming === "today" ? "Due today · " : ""}
                      {date(rec.nextDate)}
                    </span>
                  </td>
                  <td>{rec.nextActionLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  </>
}
