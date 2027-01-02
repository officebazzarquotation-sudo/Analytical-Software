import { useCallback, useMemo, useRef, useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useSearchParams } from "react-router-dom"
import { BookOpen, Copy, Mail, Pencil, SlidersHorizontal } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { Empty, Field, PageHeader, SearchField, Select } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { fyLabel } from "@/domain/dates"
import {
  buildFollowUpV2Records,
  CUSTOMER_SEGMENTS,
  effectiveCoverageDate,
  LAST_PURCHASE_BUCKETS,
  lastPurchaseBucket,
  PRIORITY_LABELS,
  type CustomerSegment,
  type LastPurchaseBucketKey,
  type V2CustomerRecord,
} from "@/domain/follow-ups/v2"
import { followUpTabs as tabs } from "@/domain/follow-ups/workflow"
import {
  COMMUNICATION_METHODS,
  eventCommunicationMethods,
  FOLLOW_UP_OUTCOMES,
  FOLLOW_UP_PEOPLE,
  FOLLOW_UP_STATUSES,
  PRIORITY_LEVELS,
} from "@/domain/types"
import { REASONS } from "@/domain/products/types"
import { MethodLabel } from "./contact-attribution"
import { EmailComposer } from "./email-composer"
import { FollowUpWorkspace, type WorkspaceEntry } from "./follow-up-action"

type Tab = typeof tabs[number][0]

const emptyFilters = {
  search: "",
  reason: "",
  status: "",
  priority: "",
  person: "",
  method: "",
  outcome: "",
  fy: "",
  lastFrom: "",
  lastTo: "",
  expectedFrom: "",
  expectedTo: "",
  nextFrom: "",
  nextTo: "",
  valueMin: "",
  valueMax: "",
  contacted: "",
  hasMobile: "",
  hasEmail: "",
}

const CUSTOMER_CATEGORY_GUIDE: ReadonlyArray<{
  key: CustomerSegment
  label: string
  tagline: string
  action: string
}> = [
  {
    key: "current-fy-overdue",
    label: "Current FY Overdue",
    tagline: "Regular buyers over 7 days late this year.",
    action: "Call first to check stock needs.",
  },
  {
    key: "reactivation",
    label: "Customer Reactivation",
    tagline: "Old regular buyers who stopped ordering.",
    action: "Call to win them back.",
  },
  {
    key: "repeat-dev",
    label: "Repeat Purchase Development",
    tagline: "Bought once or twice; no cycle yet.",
    action: "Follow up after 30 days.",
  },
  {
    key: "new-business",
    label: "New Business Development",
    tagline: "Saved contacts with no bills yet.",
    action: "Verify details first, then share catalogue.",
  },
  {
    key: "grace-period",
    label: "Grace Period",
    tagline: "Slightly late (within 7-day buffer).",
    action: "Wait — moves to Overdue on day 8.",
  },
  {
    key: "active",
    label: "Active Customers",
    tagline: "Buying on time; next order not due yet.",
    action: "No need to chase.",
  },
]

function conciseNextAction(rec: V2CustomerRecord): string {
  if (rec.isDisabled) return rec.verificationStatus === "do_not_contact" ? "Do Not Contact" : "Business Closed"
  if (rec.tab === "completed") return "Completed"
  if (rec.callbackTiming === "overdue" || rec.callbackTiming === "today") return "Call Back"
  if (rec.openComplaint) return "Resolve Complaint"
  if (rec.latestOutcome === "Quotation Requested" || rec.latestOutcome === "Quotation Sent") return "Follow Up Quotation"
  if (rec.latestOutcome === "Order Expected") return "Follow Up Order"
  if (rec.tab === "scheduled") return "Call Back"
  if (rec.segment === "grace-period") return "Monitor Grace"
  if (rec.segment === "active") return "Active"
  return "Contact Customer"
}

export function FollowUpReport() {
  const { overview, date, state, today, authUser } = useDemo()
  const isOwner = authUser?.role !== "staff"
  const [params, setParams] = useSearchParams()
  const [filters, setFilters] = useState(emptyFilters)
  const [more, setMore] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [feedback, setFeedback] = useState("")
  const [drawer, setDrawer] = useState<{ id: string; entry: WorkspaceEntry }>()
  const [emailTarget, setEmailTarget] = useState<string>()
  const trigger = useRef<HTMLElement>(null)
  const results = useRef<HTMLParagraphElement>(null)

  // URL-driven parameters (linked from Follow-up Dashboard cards & segments)
  const customerId = params.get("customer")
  const segmentParam = (params.get("segment") ?? "") as "" | CustomerSegment
  const rawBucket = params.get("bucket") ?? ""
  const bucketParam = LAST_PURCHASE_BUCKETS.some(b => b.key === rawBucket) ? (rawBucket as LastPurchaseBucketKey) : ""
  const callbackParam = params.get("callback") ?? ""
  const scopeParam = params.get("scope") ?? ""
  const todayParam = params.get("today") === "1"
  const tab: Tab = tabs.find(([key]) => key === params.get("tab"))?.[0] ?? (customerId ? "all" : "to-contact")
  const bucketAsOf = useMemo(
    () => effectiveCoverageDate(state.coverage?.invoice, today),
    [state.coverage?.invoice, today],
  )

  const records = useMemo(
    () => buildFollowUpV2Records(state, overview, today, { includeFinancialWeight: isOwner }),
    [state, overview, today, isOwner],
  )
  const recordMap = useMemo(() => new Map(records.map(r => [r.customerId, r])), [records])

  const contactPeople = useMemo(() => [...new Set<string>([
    ...(state.staffMembers ?? []).filter(m => m.role === "staff" && m.id !== "staff").map(m => m.name),
    ...FOLLOW_UP_PEOPLE,
    ...state.followUps.flatMap(e => e.followUpBy ? [e.followUpBy] : []),
  ])], [state.staffMembers, state.followUps])

  const fyOptions = useMemo(() => {
    const yrs = new Set<number>()
    for (const r of records) if (r.lastPurchaseFy !== null) yrs.add(r.lastPurchaseFy)
    return [...yrs].sort((a, b) => b - a)
  }, [records])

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

  // Determine active record pool (shared across all authorised staff — no assignment restrictions!)
  const pool = useMemo(() => {
    let base = records
    if (customerId) base = base.filter(r => r.customerId === customerId)
    else {
      if (segmentParam) base = base.filter(r => r.segment === segmentParam)
      if (bucketParam) base = base.filter(r => lastPurchaseBucket(r.lastPurchaseDate, bucketAsOf) === bucketParam)
      if (!segmentParam && !bucketParam && scopeParam !== "all" && tab !== "all") {
        base = base.filter(r => r.actionable)
      }
    }
    return base
  }, [records, customerId, segmentParam, bucketParam, bucketAsOf, scopeParam, tab])

  const tabCounts = useMemo(() => {
    let base = records
    if (customerId) base = base.filter(r => r.customerId === customerId)
    else {
      if (segmentParam) base = base.filter(r => r.segment === segmentParam)
      if (bucketParam) base = base.filter(r => lastPurchaseBucket(r.lastPurchaseDate, bucketAsOf) === bucketParam)
    }
    const out: Record<Tab, number> = {
      "to-contact": 0, "in-progress": 0, "quotation-order": 0, complaint: 0, scheduled: 0, completed: 0, all: base.length,
    }
    for (const r of base) {
      if (r.actionable || customerId || segmentParam || bucketParam) out[r.tab]++
    }
    return out
  }, [records, customerId, segmentParam, bucketParam, bucketAsOf])

  const matches = useMemo(() => {
    const term = filters.search.trim().toLowerCase()
    const minVal = filters.valueMin ? Number(filters.valueMin) * 100 : null
    const maxVal = filters.valueMax ? Number(filters.valueMax) * 100 : null

    return pool
      .filter(r => {
        if (todayParam && tab === "completed") {
          const doneToday = state.followUps.some(e => e.customerId === r.customerId && e.contactDate === today && e.status === "Completed")
          if (!doneToday) return false
        } else if (tab !== "all" && r.tab !== tab) {
          return false
        }
        if (callbackParam && r.callbackTiming !== callbackParam) return false
        if (term) {
          const name = r.account.customer.name.toLowerCase()
          const mobiles = (r.account.customer.mobileNumbers ?? []).join(" ").toLowerCase()
          const email = (r.account.customer.email ?? "").toLowerCase()
          const city = (r.account.customer.city ?? "").toLowerCase()
          if (!name.includes(term) && !mobiles.includes(term) && !email.includes(term) && !city.includes(term)) return false
        }
        if (filters.reason && !r.account.followUp.allReasons.some(re => re.kind === filters.reason) && !r.primaryReasonLabel.toLowerCase().includes(filters.reason.toLowerCase())) return false
        if (filters.status && r.status !== filters.status) return false
        if (filters.priority && r.priority !== filters.priority) return false
        if (filters.person) {
          const p = r.latestEvent?.followUpBy ?? ""
          if (filters.person === "missing") { if (p) return false }
          else if (p !== filters.person) return false
        }
        if (filters.method) {
          const methods = eventCommunicationMethods(r.latestEvent)
          if (filters.method === "missing") { if (methods.length > 0) return false }
          else if (!methods.includes(filters.method as typeof COMMUNICATION_METHODS[number])) return false
        }
        if (filters.outcome && (r.latestOutcome ?? "") !== filters.outcome) return false
        if (filters.fy && String(r.lastPurchaseFy ?? "") !== filters.fy) return false
        if (filters.lastFrom && (!r.lastPurchaseDate || r.lastPurchaseDate < filters.lastFrom)) return false
        if (filters.lastTo && (!r.lastPurchaseDate || r.lastPurchaseDate > filters.lastTo)) return false
        if (filters.expectedFrom && (!r.account.activity.expected || r.account.activity.expected < filters.expectedFrom)) return false
        if (filters.expectedTo && (!r.account.activity.expected || r.account.activity.expected > filters.expectedTo)) return false
        if (filters.nextFrom && (!r.nextDate || r.nextDate < filters.nextFrom)) return false
        if (filters.nextTo && (!r.nextDate || r.nextDate > filters.nextTo)) return false
        if (isOwner && minVal !== null && r.account.totals.net < minVal) return false
        if (isOwner && maxVal !== null && r.account.totals.net > maxVal) return false
        if (filters.contacted === "yes" && !r.contactedEver) return false
        if (filters.contacted === "no" && r.contactedEver) return false
        if (filters.hasMobile === "yes" && !r.hasMobile) return false
        if (filters.hasMobile === "no" && r.hasMobile) return false
        if (filters.hasEmail === "yes" && !r.hasEmail) return false
        if (filters.hasEmail === "no" && r.hasEmail) return false
        return true
      })
      .sort((a, b) =>
        (b.lastPurchaseDate ?? "").localeCompare(a.lastPurchaseDate ?? "") ||
        b.priorityScore - a.priorityScore ||
        a.account.customer.name.localeCompare(b.account.customer.name),
      )
  }, [pool, tab, todayParam, callbackParam, state.followUps, today, filters, isOwner])

  const moreCount = Object.entries(filters).filter(([k, v]) => k !== "search" && Boolean(v)).length
  const hasAnyFilter = Boolean(customerId || segmentParam || bucketParam || callbackParam || todayParam || scopeParam || Object.values(filters).some(Boolean))

  function setFilter<K extends keyof typeof filters>(key: K, value: typeof filters[K]) {
    setFilters(prev => ({ ...prev, [key]: value }))
  }
  function updateParam(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k)
      else next.set(k, v)
    }
    setParams(next, { replace: true })
  }
  function clearFilters() {
    setFilters(emptyFilters)
    setParams({ tab: "to-contact" }, { replace: true })
  }

  const open = useCallback((rec: V2CustomerRecord, entry: WorkspaceEntry, element: HTMLElement) => {
    trigger.current = element
    setDrawer({ id: rec.customerId, entry })
  }, [])
  function close() {
    setDrawer(undefined)
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : results.current)?.focus({ preventScroll: true }))
  }
  const copyMobile = useCallback(async (mobile: string) => {
    try { await navigator.clipboard.writeText(mobile); setFeedback("Mobile number copied.") }
    catch { setFeedback("Select the mobile number to copy manually.") }
  }, [])

  // Clean 5-column table — crisp readability, zero unnecessary columns
  const columns = useMemo<ColumnDef<V2CustomerRecord>[]>(() => [
    {
      header: "Customer",
      accessorFn: r => r.account.customer.name,
      cell: ({ row: { original: rec } }) => {
        const mobiles = rec.account.customer.mobileNumbers ?? []
        return <div className="follow-up-customer">
          <button type="button" className="table-link" aria-haspopup="dialog" onClick={e => open(rec, "record", e.currentTarget)}>
            {rec.account.customer.name}
          </button>
          {mobiles.length > 0 ? (
            <span className="follow-up-mobile">
              {mobiles[0]}
              <Button variant="ghost" size="icon-xs" aria-label={"Copy " + mobiles[0]} title="Copy mobile number"
                onClick={() => void copyMobile(mobiles[0])}><Copy /></Button>
              {mobiles.length > 1 && <small>+{mobiles.length - 1}</small>}
            </span>
          ) : <small className="cell-note">Mobile number missing</small>}
          {rec.account.customer.city && <small className="cell-note">{rec.account.customer.city}</small>}
        </div>
      },
    },
    {
      header: "Follow-up Reason",
      id: "reason",
      cell: ({ row: { original: rec } }) => (
        <div className="follow-up-reason">
          <strong>{rec.primaryReasonLabel}</strong>
          <small className="cell-note">
            {rec.lastPurchaseDate ? `Last purchase ${date(rec.lastPurchaseDate)}` : "No recorded invoices"}
            {rec.segment !== "current-fy-overdue" && ` · ${rec.segmentLabel}`}
          </small>
          <button type="button" className="text-link" aria-haspopup="dialog"
            onClick={e => open(rec, "reasons", e.currentTarget)}>View details</button>
        </div>
      ),
    },
    {
      header: "Last Contact",
      accessorFn: r => r.latestEvent?.contactDate ?? "",
      cell: ({ row: { original: rec } }) => {
        const ev = rec.latestEvent
        const methods = eventCommunicationMethods(ev)
        const outcomeLabel = ev ? (ev.outcome ?? ev.response) : ""
        return ev ? (
          <div className="follow-up-contact">
            <strong>{date(ev.contactDate)}</strong>
            <small className="cell-note">
              {ev.followUpBy ?? "Not recorded"}
              {methods.map(m => <span key={m}> · <MethodLabel method={m} /></span>)}
            </small>
            {outcomeLabel && <span className="follow-up-outcome-label">{outcomeLabel}</span>}
            {ev.remarks && (
              <small className="follow-up-note-preview" title={ev.remarks}>
                {ev.remarks}
              </small>
            )}
          </div>
        ) : <span className="cell-note">Not Contacted</span>
      },
    },
    {
      header: "Next Action",
      id: "next",
      cell: ({ row: { original: rec } }) => (
        <div className="follow-up-next">
          <strong>{conciseNextAction(rec)}</strong>
          {rec.callbackTiming !== "none" && rec.nextDate && (
            <small className={rec.callbackTiming !== "upcoming" ? "callback-flag" : "cell-note"}>
              {rec.callbackTiming === "overdue" ? "Overdue · " : rec.callbackTiming === "today" ? "Due today · " : ""}
              {date(rec.nextDate)}{rec.nextTime ? ` ${rec.nextTime}` : ""}
            </small>
          )}
        </div>
      ),
    },
    {
      header: "Action",
      id: "action",
      cell: ({ row: { original: rec } }) => (
        <span className="follow-up-action-group">
          <span className="follow-up-edit">
            <Button aria-label="Compose Email" aria-haspopup="dialog" type="button" variant="outline" size="icon-sm"
              onClick={() => setEmailTarget(rec.customerId)}><Mail aria-hidden="true" /></Button>
            <span className="follow-up-edit-tooltip" aria-hidden="true">Compose Email</span>
          </span>
          <span className="follow-up-edit">
            <Button aria-label="Update Follow-up" aria-haspopup="dialog" type="button" variant="outline" size="icon-sm"
              onClick={e => open(rec, "record", e.currentTarget)}><Pencil aria-hidden="true" /></Button>
            <span className="follow-up-edit-tooltip" aria-hidden="true">Update Follow-up</span>
          </span>
        </span>
      ),
    },
  ], [open, copyMobile, date])

  const drawerRec = drawer ? recordMap.get(drawer.id) : undefined
  const emailRec = emailTarget ? recordMap.get(emailTarget) : undefined
  const filterKey = JSON.stringify([tab, customerId, segmentParam, bucketParam, callbackParam, scopeParam, todayParam, filters])

  return <>
    <PageHeader
      title="Follow-up Management"
      description="Manage customer communication, requirements and scheduled callbacks."
    />

    {feedback && <p role="status" className="feedback success">{feedback}</p>}

    <section className="panel report-panel follow-up-report fm-clean-panel">
      <Tabs value={tab} onValueChange={value => updateParam({ tab: value, today: null, callback: null })}>
        <div className="tabs-heading">
          <TabsList variant="line" aria-label="Follow-up status">
            {tabs.map(([key, label]) => (
              <TabsTrigger value={key} key={key}>{label}<span className="tab-count">{tabCounts[key].toLocaleString("en-IN")}</span></TabsTrigger>
            ))}
          </TabsList>
        </div>

        {/* Compact single-row filter bar */}
        <div className="table-tools fm-filter-row">
          <Field label="Quick Search">
            <SearchField value={filters.search} label="Search name, mobile, email or city" onChange={v => setFilter("search", v)} />
          </Field>
          <Field label="Customer Category">
            <Select aria-label="Customer Category" value={segmentParam}
              onChange={e => updateParam({ segment: e.target.value || null, tab: e.target.value ? "all" : tab })}>
              <option value="">All Categories</option>
              {CUSTOMER_SEGMENTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
            </Select>
          </Field>
          <Field label="Last Purchase Bucket">
            <Select aria-label="Last Purchase Bucket" value={bucketParam}
              onChange={e => updateParam({ bucket: e.target.value || null, tab: e.target.value ? "all" : tab, scope: e.target.value ? "all" : null })}>
              <option value="">All Ages</option>
              {LAST_PURCHASE_BUCKETS.map(b => (
                <option key={b.key} value={b.key}>{b.label} ({b.rangeLabel})</option>
              ))}
            </Select>
          </Field>
          <Popover open={guideOpen} onOpenChange={setGuideOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="category-guide-btn"
                aria-label="Customer Category guide"
                title="Customer Category guide"
              >
                <BookOpen aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="category-guide-popover">
              <div className="category-guide-head">
                <strong>Customer Categories</strong>
                <span>{records.length.toLocaleString("en-IN")} total</span>
              </div>
              <ul className="category-guide-list">
                {CUSTOMER_CATEGORY_GUIDE.map(item => (
                  <li key={item.key}>
                    <button
                      type="button"
                      className="category-guide-item"
                      onClick={() => {
                        updateParam({ segment: item.key, tab: "all", today: null, callback: null })
                        setGuideOpen(false)
                      }}
                    >
                      <div className="category-guide-title">
                        <strong>{item.label}</strong>
                        <span className="tab-count">{segmentCounts[item.key].toLocaleString("en-IN")}</span>
                      </div>
                      <p className="category-guide-tagline">{item.tagline}</p>
                      <p className="category-guide-action">{item.action}</p>
                    </button>
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
          <Button type="button" variant="outline" aria-expanded={more} aria-controls="more-follow-up-filters" onClick={() => setMore(!more)}>
            <SlidersHorizontal />More Filters{moreCount > 0 && <span className="tab-count">{moreCount}</span>}
          </Button>
          {hasAnyFilter && <Button type="button" variant="ghost" onClick={clearFilters}>Clear Filters</Button>}
        </div>

        {more && (
          <div className="table-tools follow-up-more-filters v2-more-grid" id="more-follow-up-filters">
            <Field label="Follow-up Reason">
              <Select value={filters.reason} onChange={e => setFilter("reason", e.target.value)}>
                <option value="">All reasons</option>
                {REASONS.map(r => <option key={r} value={r}>{r}</option>)}
              </Select>
            </Field>
            <Field label="Follow-up Status">
              <Select value={filters.status} onChange={e => setFilter("status", e.target.value)}>
                <option value="">All statuses</option>
                {FOLLOW_UP_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={filters.priority} onChange={e => setFilter("priority", e.target.value)}>
                <option value="">All priorities</option>
                {PRIORITY_LEVELS.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
              </Select>
            </Field>
            <Field label="Last Contacted By">
              <Select value={filters.person} onChange={e => setFilter("person", e.target.value)}>
                <option value="">All staff</option>
                {contactPeople.map(p => <option key={p} value={p}>{p}</option>)}
                <option value="missing">Not recorded</option>
              </Select>
            </Field>
            <Field label="Communication Method">
              <Select value={filters.method} onChange={e => setFilter("method", e.target.value)}>
                <option value="">All methods</option>
                {COMMUNICATION_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                <option value="missing">Not recorded</option>
              </Select>
            </Field>
            <Field label="Follow-up Outcome">
              <Select value={filters.outcome} onChange={e => setFilter("outcome", e.target.value)}>
                <option value="">All outcomes</option>
                {FOLLOW_UP_OUTCOMES.filter(o => o !== "Not Contacted").map(o => <option key={o} value={o}>{o}</option>)}
              </Select>
            </Field>
            <Field label="Financial Year">
              <Select value={filters.fy} onChange={e => setFilter("fy", e.target.value)}>
                <option value="">All FYs</option>
                {fyOptions.map(y => <option key={y} value={String(y)}>{fyLabel(y)}</option>)}
              </Select>
            </Field>
            <Field label="Last Purchase From"><input type="date" className="control" value={filters.lastFrom} onChange={e => setFilter("lastFrom", e.target.value)} /></Field>
            <Field label="Last Purchase To"><input type="date" className="control" value={filters.lastTo} onChange={e => setFilter("lastTo", e.target.value)} /></Field>
            <Field label="Expected Date From"><input type="date" className="control" value={filters.expectedFrom} onChange={e => setFilter("expectedFrom", e.target.value)} /></Field>
            <Field label="Expected Date To"><input type="date" className="control" value={filters.expectedTo} onChange={e => setFilter("expectedTo", e.target.value)} /></Field>
            <Field label="Next Follow-up From"><input type="date" className="control" value={filters.nextFrom} onChange={e => setFilter("nextFrom", e.target.value)} /></Field>
            <Field label="Next Follow-up To"><input type="date" className="control" value={filters.nextTo} onChange={e => setFilter("nextTo", e.target.value)} /></Field>
            {isOwner && <>
              <Field label="Min Purchase Value (₹)"><input type="number" min={0} className="control" value={filters.valueMin} onChange={e => setFilter("valueMin", e.target.value)} /></Field>
              <Field label="Max Purchase Value (₹)"><input type="number" min={0} className="control" value={filters.valueMax} onChange={e => setFilter("valueMax", e.target.value)} /></Field>
            </>}
            <Field label="Contacted Status">
              <Select value={filters.contacted} onChange={e => setFilter("contacted", e.target.value)}>
                <option value="">All</option>
                <option value="yes">Contacted</option>
                <option value="no">Not Contacted</option>
              </Select>
            </Field>
            <Field label="Mobile Available">
              <Select value={filters.hasMobile} onChange={e => setFilter("hasMobile", e.target.value)}>
                <option value="">Any</option>
                <option value="yes">Available</option>
                <option value="no">Missing</option>
              </Select>
            </Field>
            <Field label="Email Available">
              <Select value={filters.hasEmail} onChange={e => setFilter("hasEmail", e.target.value)}>
                <option value="">Any</option>
                <option value="yes">Available</option>
                <option value="no">Missing</option>
              </Select>
            </Field>
          </div>
        )}

        <div className="follow-up-results">
          <p ref={results} tabIndex={-1} aria-live="polite">
            {matches.length.toLocaleString("en-IN")} {matches.length === 1 ? "customer" : "customers"}
            {segmentParam && ` · ${CUSTOMER_SEGMENTS.find(s => s.key === segmentParam)?.label}`}
            {bucketParam && (() => {
              const b = LAST_PURCHASE_BUCKETS.find(item => item.key === bucketParam)
              return b ? ` · ${b.label} (${b.rangeLabel})` : ""
            })()}
            {callbackParam === "today" && " · Due today"}
            {callbackParam === "overdue" && " · Overdue callbacks"}
            {todayParam && " · Completed today"}
          </p>
          {customerId && (
            <div className="inline-actions">
              <span className="filter-indicator">{recordMap.get(customerId)?.account.customer.name ?? "Customer"}</span>
              <Button variant="ghost" size="sm" onClick={() => updateParam({ customer: null })}>Clear customer</Button>
            </div>
          )}
        </div>

        {tabs.map(([key, label]) => (
          <TabsContent value={key} key={key}>
            {tab === key && (
              <DataTable
                key={filterKey}
                data={matches}
                columns={columns}
                caption={label + " follow-ups"}
                preservePage
                pageSize={20}
                emptyContent={<Empty detail="No customers match the selected filters." />}
              />
            )}
          </TabsContent>
        ))}
      </Tabs>
    </section>

    {drawer && drawerRec && (
      <FollowUpWorkspace
        key={drawer.id}
        row={drawerRec.account.followUp}
        record={drawerRec}
        entry={drawer.entry}
        onClose={close}
        onSaved={() => setFeedback("Follow-up saved to " + drawerRec.account.customer.name + "’s history.")}
      />
    )}
    {emailTarget && emailRec && (
      <EmailComposer
        key={emailTarget}
        customerId={emailRec.customerId}
        companyName={emailRec.account.customer.name}
        initialEmail={emailRec.account.customer.email ?? ""}
        record={emailRec}
        staffName={authUser?.name?.toLowerCase() === "staff" ? "" : (authUser?.name ?? "")}
        senderCompany="Office Bazzar"
        onClose={() => setEmailTarget(undefined)}
        onLogged={msg => setFeedback(msg)}
      />
    )}
  </>
}
