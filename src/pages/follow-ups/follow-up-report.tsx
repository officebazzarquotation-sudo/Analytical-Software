import { useCallback, useMemo, useRef, useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useSearchParams } from "react-router-dom"
import {
  Activity,
  AlarmClock,
  BarChart3,
  Bot,
  CalendarClock,
  CalendarDays,
  CircleCheck,
  ClipboardList,
  Copy,
  MessageSquareWarning,
  Pencil,
  PhoneCall,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  Users,
} from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Empty, Field, PageHeader, SearchField, Select } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { fyLabel } from "@/domain/dates"
import {
  buildFollowUpV2Records,
  computeAutoAllocationPlan,
  CUSTOMER_SEGMENTS,
  DEFAULT_V2_CONFIG,
  normalizeV2Config,
  PRIORITY_LABELS,
  VERIFICATION_LABELS,
  type CustomerSegment,
  type V2CustomerRecord,
} from "@/domain/follow-ups/v2"
import { followUpTabs as tabs } from "@/domain/follow-ups/workflow"
import {
  COMMUNICATION_METHODS,
  FOLLOW_UP_PEOPLE,
  FOLLOW_UP_STATUSES,
  PRIORITY_LEVELS,
  VERIFICATION_STATUSES,
} from "@/domain/types"
import { REASONS } from "@/domain/products/types"
import { MethodLabel } from "./contact-attribution"
import { FollowUpWorkspace, type WorkspaceEntry } from "./follow-up-action"
import { FollowUpCoverage } from "./follow-up-coverage"
import { FollowUpV2ConfigDialog } from "./follow-up-v2-config"
import { MarketingPerformancePanel } from "./marketing-performance"
import { OwnerAutomationPanel } from "./owner-automation-panel"
import { buildStaffCapacityStates } from "@/domain/follow-ups/automation"
import { loadNeonWorkspace, transferCustomerOwnershipApi } from "@/repositories/neon-repository"

type Tab = typeof tabs[number][0]
type ScopeView = "actionable" | "my-tasks" | "unassigned" | "all-db"

const emptyFilters = {
  search: "",
  segment: "" as "" | CustomerSegment,
  status: "",
  reason: "",
  priority: "",
  assignedTo: "",
  person: "",
  method: "",
  fy: "",
  lastFrom: "",
  lastTo: "",
  expectedFrom: "",
  expectedTo: "",
  nextFrom: "",
  nextTo: "",
  overdueMin: "",
  overdueMax: "",
  valueMin: "",
  valueMax: "",
  product: "",
  contacted: "",
  hasMobile: "",
  hasEmail: "",
  verification: "",
  callback: "",
}

const MARKETER_STORAGE_KEY = "ob_v2_active_marketer"

function readStoredMarketer() {
  try { return window.localStorage.getItem(MARKETER_STORAGE_KEY) ?? "" }
  catch { return "" }
}

export function FollowUpReport() {
  const { overview, date, state, today, authUser, repository, commit } = useDemo()
  const isOwner = authUser?.role !== "staff"
  const isIndividualStaffUser = authUser?.role === "staff" && authUser.id !== "staff" && authUser.email.toLowerCase() !== "staff"
  const [params, setParams] = useSearchParams()
  const [filters, setFilters] = useState(emptyFilters)
  const [more, setMore] = useState(false)
  const [onlyCompletedToday, setOnlyCompletedToday] = useState(false)
  const [scope, setScope] = useState<ScopeView>(isIndividualStaffUser ? "my-tasks" : "actionable")
  const [activeMarketer, setActiveMarketer] = useState<string>(() => isIndividualStaffUser && authUser ? authUser.name : readStoredMarketer())
  const [customMarketer, setCustomMarketer] = useState("")
  const [showConfig, setShowConfig] = useState(false)
  const [showPerf, setShowPerf] = useState(false)
  const [showAutomation, setShowAutomation] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [bulkAssignee, setBulkAssignee] = useState("")
  const [bulkCustom, setBulkCustom] = useState("")
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState("")
  const [error, setError] = useState("")
  const [drawer, setDrawer] = useState<{ id: string; entry: WorkspaceEntry }>()
  const trigger = useRef<HTMLElement>(null)
  const results = useRef<HTMLParagraphElement>(null)

  const config = useMemo(() => normalizeV2Config(state.followUpV2Config ?? DEFAULT_V2_CONFIG), [state.followUpV2Config])
  const customerId = params.get("customer")
  const tab: Tab = tabs.find(([key]) => key === params.get("tab"))?.[0] ?? (customerId ? "all" : "to-contact")

  const staffDirectory = useMemo(
    () => (state.staffMembers ?? []).filter(m => m.role === "staff"),
    [state.staffMembers],
  )
  const myStaffRecord = useMemo(
    () => isIndividualStaffUser && authUser ? staffDirectory.find(m => m.id === authUser.id) : undefined,
    [isIndividualStaffUser, authUser, staffDirectory],
  )
  const myTaskCustomerIds = useMemo(() => {
    const ids = new Set<string>()
    if (!isIndividualStaffUser || !authUser) return ids
    for (const t of state.autoTasks ?? []) {
      if (t.assignedUserId === authUser.id && t.status !== "Completed") ids.add(t.customerId)
    }
    for (const m of Object.values(state.customerMeta ?? {})) {
      if (m.assignedUserId === authUser.id || m.assignedTo?.toLowerCase() === authUser.name.toLowerCase()) ids.add(m.customerId)
    }
    return ids
  }, [isIndividualStaffUser, authUser, state.autoTasks, state.customerMeta])

  const myCapacityState = useMemo(() => {
    if (!myStaffRecord) return undefined
    return buildStaffCapacityStates([myStaffRecord], state.autoTasks ?? [], config, today).get(myStaffRecord.id)
  }, [myStaffRecord, state.autoTasks, config, today])

  const records = useMemo(() => {
    const all = buildFollowUpV2Records(state, overview, today, { includeFinancialWeight: isOwner })
    if (!isIndividualStaffUser) return all
    return all.filter(r => myTaskCustomerIds.has(r.customerId))
  }, [state, overview, today, isOwner, isIndividualStaffUser, myTaskCustomerIds])
  const recordMap = useMemo(() => new Map(records.map(r => [r.customerId, r])), [records])

  const effectiveMarketer = activeMarketer === "__other__" ? customMarketer.trim() : activeMarketer
  const marketers = useMemo(() => [...new Set<string>([
    ...FOLLOW_UP_PEOPLE,
    ...state.followUps.flatMap(e => e.followUpBy ? [e.followUpBy] : []),
    ...Object.values(state.customerMeta ?? {}).flatMap(m => m.assignedTo ? [m.assignedTo] : []),
  ])], [state.followUps, state.customerMeta])

  const fyOptions = useMemo(() => {
    const yrs = new Set<number>()
    for (const r of records) if (r.lastPurchaseFy !== null) yrs.add(r.lastPurchaseFy)
    return [...yrs].sort((a, b) => b - a)
  }, [records])

  const productOptions = useMemo(() => {
    return [...state.products].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200)
  }, [state.products])

  // Segment dynamic counts over ALL customers (always sums to total DB customers!)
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

  // Actionable daily queues (prevent dumping 5,981 contacts into default To Contact!)
  const dailyPool = useMemo(() => records.filter(r => r.actionable), [records])
  const completedTodayCount = useMemo(() => {
    const set = new Set<string>()
    for (const ev of state.followUps) {
      if (ev.contactDate === today && ev.status === "Completed") set.add(ev.customerId + ":" + (ev.taskId ?? ev.id))
    }
    return set.size
  }, [state.followUps, today])

  const marketerCompletedToday = useMemo(() => {
    if (!effectiveMarketer) {
      const set = new Set<string>()
      for (const ev of state.followUps) if (ev.contactDate === today) set.add(ev.customerId)
      return set.size
    }
    const set = new Set<string>()
    for (const ev of state.followUps) {
      if (ev.contactDate === today && ev.followUpBy?.toLowerCase() === effectiveMarketer.toLowerCase()) set.add(ev.customerId)
    }
    return set.size
  }, [state.followUps, today, effectiveMarketer])

  const dailyCards = useMemo(() => [
    { key: "to-contact", title: "To Contact", count: dailyPool.filter(r => r.tab === "to-contact").length, icon: PhoneCall, tab: "to-contact" as Tab, callback: "", completed: false },
    { key: "due-today", title: "Due Today", count: dailyPool.filter(r => r.callbackTiming === "today").length, icon: CalendarClock, tab: "all" as Tab, callback: "today", completed: false },
    { key: "overdue-cb", title: "Overdue Callbacks", count: dailyPool.filter(r => r.callbackTiming === "overdue").length, icon: AlarmClock, tab: "all" as Tab, callback: "overdue", completed: false },
    { key: "in-progress", title: "In Progress", count: dailyPool.filter(r => r.tab === "in-progress").length, icon: Activity, tab: "in-progress" as Tab, callback: "", completed: false },
    { key: "quotation-order", title: "Quotation & Order", count: dailyPool.filter(r => r.tab === "quotation-order").length, icon: ClipboardList, tab: "quotation-order" as Tab, callback: "", completed: false },
    { key: "complaint", title: "Complaint", count: dailyPool.filter(r => r.tab === "complaint").length, icon: MessageSquareWarning, tab: "complaint" as Tab, callback: "", completed: false },
    { key: "scheduled", title: "Scheduled", count: dailyPool.filter(r => r.tab === "scheduled").length, icon: CalendarDays, tab: "scheduled" as Tab, callback: "", completed: false },
    { key: "completed-today", title: "Completed Today", count: completedTodayCount, icon: CircleCheck, tab: "completed" as Tab, callback: "", completed: true },
  ], [dailyPool, completedTodayCount])

  // Choose base dataset depending on active segment / scope / customer query
  const scopedBase = useMemo(() => {
    let base = records
    if (customerId) base = base.filter(r => r.customerId === customerId)
    else if (filters.segment) base = base.filter(r => r.segment === filters.segment)
    else if (scope === "actionable") base = dailyPool
    else if (scope === "my-tasks") {
      base = effectiveMarketer
        ? base.filter(r => r.assignedTo?.toLowerCase() === effectiveMarketer.toLowerCase())
        : base.filter(r => Boolean(r.assignedTo))
    } else if (scope === "unassigned") {
      base = dailyPool.filter(r => !r.assignedTo)
    }
    return base
  }, [records, dailyPool, customerId, filters.segment, scope, effectiveMarketer])

  const tabCounts = useMemo(() => {
    const out: Record<Tab, number> = {
      "to-contact": 0, "in-progress": 0, "quotation-order": 0, complaint: 0, scheduled: 0, completed: 0, all: 0,
    }
    for (const r of scopedBase) {
      out[r.tab]++
      out.all++
    }
    return out
  }, [scopedBase])

  const matches = useMemo(() => {
    const term = filters.search.trim().toLowerCase()
    const minOverdue = filters.overdueMin ? Number(filters.overdueMin) : null
    const maxOverdue = filters.overdueMax ? Number(filters.overdueMax) : null
    const minVal = filters.valueMin ? Number(filters.valueMin) * 100 : null
    const maxVal = filters.valueMax ? Number(filters.valueMax) * 100 : null

    return scopedBase
      .filter(r => {
        if (onlyCompletedToday && tab === "completed") {
          const doneToday = state.followUps.some(e => e.customerId === r.customerId && e.contactDate === today && e.status === "Completed")
          if (!doneToday) return false
        } else if (tab !== "all" && r.tab !== tab) {
          return false
        }
        if (term) {
          const name = r.account.customer.name.toLowerCase()
          const mobiles = (r.account.customer.mobileNumbers ?? []).join(" ").toLowerCase()
          const city = (r.account.customer.city ?? "").toLowerCase()
          if (!name.includes(term) && !mobiles.includes(term) && !city.includes(term)) return false
        }
        if (filters.status && r.status !== filters.status) return false
        if (filters.reason && !r.account.followUp.allReasons.some(re => re.kind === filters.reason) && !r.primaryReasonLabel.toLowerCase().includes(filters.reason.toLowerCase())) return false
        if (filters.priority && r.priority !== filters.priority) return false
        if (filters.assignedTo) {
          if (filters.assignedTo === "__unassigned__") { if (r.assignedTo) return false }
          else if (r.assignedTo !== filters.assignedTo) return false
        }
        if (filters.person) {
          const evPerson = r.latestEvent?.followUpBy ?? ""
          if (filters.person === "missing") { if (evPerson) return false }
          else if (evPerson !== filters.person) return false
        }
        if (filters.method) {
          const evMethod = r.latestEvent?.communicationMethod ?? ""
          if (filters.method === "missing") { if (evMethod) return false }
          else if (evMethod !== filters.method) return false
        }
        if (filters.fy && String(r.lastPurchaseFy ?? "") !== filters.fy) return false
        if (filters.lastFrom && (!r.lastPurchaseDate || r.lastPurchaseDate < filters.lastFrom)) return false
        if (filters.lastTo && (!r.lastPurchaseDate || r.lastPurchaseDate > filters.lastTo)) return false
        if (filters.expectedFrom && (!r.account.activity.expected || r.account.activity.expected < filters.expectedFrom)) return false
        if (filters.expectedTo && (!r.account.activity.expected || r.account.activity.expected > filters.expectedTo)) return false
        if (filters.nextFrom && (!r.nextDate || r.nextDate < filters.nextFrom)) return false
        if (filters.nextTo && (!r.nextDate || r.nextDate > filters.nextTo)) return false
        if (minOverdue !== null && r.overdueDays < minOverdue) return false
        if (maxOverdue !== null && r.overdueDays > maxOverdue) return false
        if (isOwner && minVal !== null && r.account.totals.net < minVal) return false
        if (isOwner && maxVal !== null && r.account.totals.net > maxVal) return false
        if (filters.product && !r.account.transactions.some(t => t.product.id === filters.product)) return false
        if (filters.contacted === "yes" && !r.contactedEver) return false
        if (filters.contacted === "no" && r.contactedEver) return false
        if (filters.hasMobile === "yes" && !r.hasMobile) return false
        if (filters.hasMobile === "no" && r.hasMobile) return false
        if (filters.hasEmail === "yes" && !r.hasEmail) return false
        if (filters.hasEmail === "no" && r.hasEmail) return false
        if (filters.verification && r.verificationStatus !== filters.verification) return false
        if (filters.callback && r.callbackTiming !== filters.callback) return false
        return true
      })
      .sort((a, b) => b.priorityScore - a.priorityScore || a.account.customer.name.localeCompare(b.account.customer.name))
  }, [scopedBase, filters, onlyCompletedToday, tab, state.followUps, today, isOwner])

  const activeFilterCount = Object.values(filters).filter(Boolean).length + (onlyCompletedToday ? 1 : 0)

  function filter<K extends keyof typeof filters>(key: K, value: typeof filters[K]) {
    setFilters(prev => ({ ...prev, [key]: value }))
  }
  function selectTab(value: Tab) {
    const next = new URLSearchParams(params)
    next.set("tab", value)
    setParams(next, { replace: true })
  }
  function clearFilters() {
    setFilters(emptyFilters)
    setOnlyCompletedToday(false)
    setScope("actionable")
    setSelectedIds(new Set())
    if (customerId) setParams({ tab }, { replace: true })
  }
  function selectMarketer(value: string) {
    setActiveMarketer(value)
    try { window.localStorage.setItem(MARKETER_STORAGE_KEY, value) } catch { /* ignore */ }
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

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  async function applyBulkAssign() {
    if (!isOwner || !repository.assignCustomers || selectedIds.size === 0) return
    const target = bulkAssignee === "__other__" ? bulkCustom.trim() : bulkAssignee === "__unassign__" ? null : bulkAssignee
    if (bulkAssignee === "" || (bulkAssignee === "__other__" && !target)) {
      setError("Choose a marketing person to assign.")
      return
    }
    setBusy(true)
    setError("")
    try {
      const next = await repository.assignCustomers([...selectedIds].map(cid => ({ customerId: cid, assignedTo: target })))
      commit(next)
      setFeedback(`Assigned ${selectedIds.size} customer(s) to ${target ?? "Unassigned"}.`)
      setSelectedIds(new Set())
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  async function runAutoAllocate() {
    if (!isOwner || !repository.assignCustomers) return
    const roster = [...FOLLOW_UP_PEOPLE]
    const plan = computeAutoAllocationPlan(records, roster, config)
    if (!plan.length) {
      setFeedback("No eligible unassigned tasks available to auto-allocate right now (daily targets may already be filled).")
      return
    }
    const ok = window.confirm(`Auto-allocate ${plan.length} unassigned customer task(s) across ${roster.join(", ")} using the configured daily target (${config.dailyTarget}/person)?`)
    if (!ok) return
    setBusy(true)
    setError("")
    try {
      const next = await repository.assignCustomers(plan.map(p => ({ customerId: p.customerId, assignedTo: p.assignedTo })))
      commit(next)
      setFeedback(`Auto-allocated ${plan.length} customer task(s) across the marketing team.`)
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  const columns = useMemo<ColumnDef<V2CustomerRecord>[]>(() => {
    const cols: ColumnDef<V2CustomerRecord>[] = []
    if (isOwner) {
      cols.push({
        id: "select",
        header: () => <input type="checkbox" aria-label="Select visible page"
          checked={matches.length > 0 && matches.slice(0, 20).every(r => selectedIds.has(r.customerId))}
          onChange={e => {
            if (e.target.checked) setSelectedIds(new Set(matches.slice(0, 50).map(r => r.customerId)))
            else setSelectedIds(new Set())
          }} />,
        cell: ({ row: { original: rec } }) => <input type="checkbox" aria-label={"Select " + rec.account.customer.name}
          checked={selectedIds.has(rec.customerId)} onChange={() => toggleSelected(rec.customerId)} />,
      })
    }
    cols.push(
      {
        header: "Customer Name",
        accessorFn: r => r.account.customer.name,
        cell: ({ row: { original: rec } }) => (
          <div className="follow-up-customer">
            <button type="button" className="table-link" aria-haspopup="dialog" onClick={e => open(rec, "record", e.currentTarget)}>
              {rec.account.customer.name}
            </button>
            {rec.account.customer.city && <small className="cell-note">{rec.account.customer.city}</small>}
          </div>
        ),
      },
      {
        header: "Mobile Number",
        id: "mobile",
        cell: ({ row: { original: rec } }) => {
          const mobiles = rec.account.customer.mobileNumbers ?? []
          return mobiles.length ? (
            <span className="follow-up-mobile">
              {mobiles[0]}
              <Button variant="ghost" size="icon-xs" aria-label={"Copy " + mobiles[0]} title="Copy mobile"
                onClick={() => void copyMobile(mobiles[0])}><Copy /></Button>
              {mobiles.length > 1 && <small>+{mobiles.length - 1}</small>}
            </span>
          ) : <small className="cell-note">Missing</small>
        },
      },
      {
        header: "Category",
        accessorFn: r => r.segmentLabel,
        cell: ({ row: { original: rec } }) => (
          <div className="v2-cat-cell">
            <span className={"v2-seg-badge v2-seg-" + rec.segment}>{rec.segmentLabel}</span>
            {rec.subCategory && <small className="cell-note">{rec.subCategory === "one-time" ? "1 purchase date" : "2 purchase dates"}</small>}
            {rec.segment === "new-business" && <small className="cell-note">{VERIFICATION_LABELS[rec.verificationStatus]}</small>}
          </div>
        ),
      },
      {
        header: "Follow-up Reason",
        id: "reason",
        cell: ({ row: { original: rec } }) => (
          <div className="follow-up-reason">
            <strong>{rec.primaryReasonLabel}</strong>
            <button type="button" className="text-link" aria-haspopup="dialog"
              onClick={e => open(rec, "reasons", e.currentTarget)}>View details</button>
          </div>
        ),
      },
      {
        header: "Priority",
        accessorFn: r => r.priorityScore,
        cell: ({ row: { original: rec } }) => (
          <span className={"v2-prio v2-prio-" + rec.priority.toLowerCase()} title={PRIORITY_LABELS[rec.priority] + " · " + rec.priorityReason}>
            {rec.priority}{rec.prioritySource === "override" ? "*" : ""}
          </span>
        ),
      },
      {
        header: "Last Purchase",
        accessorFn: r => r.lastPurchaseDate ?? "",
        cell: ({ row: { original: rec } }) => (
          <div>
            <span>{date(rec.lastPurchaseDate)}</span>
            {rec.lastPurchaseFy !== null && <small className="cell-note">{rec.lastPurchaseFyLabel}</small>}
          </div>
        ),
      },
      {
        header: "Assigned To",
        accessorFn: r => r.assignedTo ?? "",
        cell: ({ row: { original: rec } }) => rec.assignedTo
          ? <span className="v2-assigned">{rec.assignedTo}</span>
          : <small className="cell-note">Unassigned</small>,
      },
      {
        header: "Last Contact",
        accessorFn: r => r.latestEvent?.contactDate ?? "",
        cell: ({ row: { original: rec } }) => {
          const ev = rec.latestEvent
          return ev ? (
            <div className="follow-up-contact">
              <strong>{date(ev.contactDate)}</strong>
              <small className="cell-note">{ev.outcome ?? ev.response}{ev.communicationMethod && <> · <MethodLabel method={ev.communicationMethod} /></>}</small>
            </div>
          ) : <span className="cell-note">Not contacted</span>
        },
      },
      {
        header: "Next Action",
        id: "next",
        cell: ({ row: { original: rec } }) => (
          <div className="follow-up-next">
            <strong>{rec.nextActionLabel}</strong>
            {rec.callbackTiming !== "none" && <small className={rec.callbackTiming !== "upcoming" ? "callback-flag" : "cell-note"}>
              {rec.callbackTiming === "overdue" ? "Overdue · " : rec.callbackTiming === "today" ? "Due today · " : ""}
              {date(rec.nextDate)}{rec.nextTime ? ` ${rec.nextTime}` : ""}
            </small>}
          </div>
        ),
      },
      {
        header: "Action",
        id: "action",
        cell: ({ row: { original: rec } }) => (
          <span className="follow-up-edit">
            <Button aria-label="Update Follow-up" aria-haspopup="dialog" type="button" variant="outline" size="icon-sm"
              onClick={e => open(rec, "record", e.currentTarget)}><Pencil aria-hidden="true" /></Button>
            <span className="follow-up-edit-tooltip" aria-hidden="true">Update Follow-up</span>
          </span>
        ),
      },
    )
    return cols
  }, [isOwner, matches, selectedIds, toggleSelected, open, copyMobile, date])

  const drawerRec = drawer ? recordMap.get(drawer.id) : undefined
  const targetPct = config.dailyTarget > 0 ? Math.min(100, Math.round((marketerCompletedToday / config.dailyTarget) * 100)) : 0
  const filterKey = JSON.stringify([tab, scope, customerId, filters, onlyCompletedToday])

  return <>
    <PageHeader
      title="Follow-up Management"
      description="Customer retention, reactivation, repeat purchase & new business development."
    />

    <FollowUpCoverage />

    {/* Individual Staff Personal Dashboard Banner */}
    {isIndividualStaffUser && authUser && (() => {
      const target = myStaffRecord?.dailyTaskTarget ?? 0
      const done = myCapacityState?.completedTodayIds.size ?? marketerCompletedToday
      const actionableCount = myCapacityState?.existingActionableIds.size ?? dailyPool.length
      const carried = myCapacityState?.carriedForwardIds.size ?? 0
      const dueToday = dailyPool.filter(r => r.callbackTiming === "today").length
      const overdueCb = dailyPool.filter(r => r.callbackTiming === "overdue").length
      const remaining = Math.max(0, target - done)
      const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0
      return <section className="v3-staff-banner" aria-label="My daily task summary">
        <div className="v3-staff-banner-title">
          <strong>{authUser.name} — My Tasks</strong>
          <small className="cell-note">Progress: <strong>{done} / {target}</strong> ({pct}%) · Fixed 7-day grace period active</small>
        </div>
        <div className="v3-staff-metric"><span>Daily Target</span><strong>{target}</strong></div>
        <div className="v3-staff-metric"><span>Actionable</span><strong>{actionableCount}</strong></div>
        <div className="v3-staff-metric"><span>Completed Today</span><strong>{done}</strong></div>
        <div className="v3-staff-metric"><span>Remaining</span><strong>{remaining}</strong></div>
        <div className="v3-staff-metric"><span>Carried Forward</span><strong>{carried}</strong></div>
        <div className="v3-staff-metric"><span>Due Today</span><strong>{dueToday}</strong></div>
        <div className="v3-staff-metric"><span>Overdue CB</span><strong>{overdueCb}</strong></div>
      </section>
    })()}

    {/* Staff selector, daily target progress & Owner controls */}
    {!isIndividualStaffUser && <section className="v2-toolbar" aria-label="Team work allocation">
      <div className="v2-marketer-bar">
        <label className="v2-inline-label" htmlFor="v2-marketer-select">
          <UserCheck size={15} aria-hidden="true" />Marketing Person
        </label>
        <Select id="v2-marketer-select" aria-label="Marketing Person" value={activeMarketer} onChange={e => selectMarketer(e.target.value)}>
          <option value="">All team members</option>
          {(staffDirectory.length > 0 ? staffDirectory.filter(m => m.active && m.automationEnabled).map(m => m.name) : FOLLOW_UP_PEOPLE).map(name => <option key={name} value={name}>{name}</option>)}
          <option value="__other__">Other (enter name)</option>
        </Select>
        {activeMarketer === "__other__" && (
          <input className="control v2-custom-marketer" placeholder="Enter name" aria-label="Custom marketing person"
            value={customMarketer} onChange={e => setCustomMarketer(e.target.value)} />
        )}
        <div className="v2-target-meter" title={`Today's progress: ${marketerCompletedToday} / ${config.dailyTarget}`}>
          <small>Daily Target: <strong>{marketerCompletedToday} / {config.dailyTarget}</strong></small>
          <div className="v2-mini-bar"><div style={{ width: `${targetPct}%` }} /></div>
        </div>
      </div>

      <div className="inline-actions v2-toolbar-actions">
        <div className="v2-scope-pills" role="group" aria-label="Queue scope">
          <button type="button" className={"v2-chip" + (scope === "actionable" && !filters.segment ? " active" : "")}
            onClick={() => { setScope("actionable"); filter("segment", "") }}>Actionable ({dailyPool.length})</button>
          <button type="button" className={"v2-chip" + (scope === "my-tasks" && !filters.segment ? " active" : "")}
            onClick={() => { setScope("my-tasks"); filter("segment", ""); selectTab("all") }}>My Tasks</button>
          <button type="button" className={"v2-chip" + (scope === "unassigned" && !filters.segment ? " active" : "")}
            onClick={() => { setScope("unassigned"); filter("segment", ""); selectTab("to-contact") }}>Unassigned</button>
          <button type="button" className={"v2-chip" + (scope === "all-db" && !filters.segment ? " active" : "")}
            onClick={() => { setScope("all-db"); filter("segment", ""); selectTab("all") }}>All Customers ({records.length})</button>
        </div>
        {isOwner && <>
          <Button type="button" variant={showAutomation ? "default" : "outline"} size="sm" onClick={() => setShowAutomation(v => !v)}>
            <Bot size={14} aria-hidden="true" />Task Assignment
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void runAutoAllocate()}>
            <Sparkles size={14} aria-hidden="true" />Auto Allocate
          </Button>
          <Button type="button" variant={showPerf ? "default" : "outline"} size="sm" onClick={() => setShowPerf(v => !v)}>
            <BarChart3 size={14} aria-hidden="true" />Performance
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setShowConfig(true)}>
            <Settings2 size={14} aria-hidden="true" />Rules
          </Button>
        </>}
      </div>
    </section>}

    {/* Daily Follow-up Dashboard (8 actionable cards) */}
    <section className="follow-up-summary v2-daily-grid" aria-label="Daily Follow-up Dashboard">
      {dailyCards.map(({ key, title, count, icon: Icon, tab: destination, callback, completed }) => {
        const pressed = tab === destination && filters.callback === callback && onlyCompletedToday === completed && scope === "actionable" && !filters.segment
        return <button key={key} className="follow-up-summary-card" type="button" aria-pressed={pressed} onClick={() => {
          setScope("actionable")
          filter("segment", "")
          filter("callback", callback)
          setOnlyCompletedToday(completed)
          selectTab(destination)
        }}>
          <Icon size={17} aria-hidden="true" />
          <span><span>{title}</span><strong>{count}</strong></span>
        </button>
      })}
    </section>

    {/* Separate compact Customer Segments strip */}
    <section className="v2-segments-strip" aria-label="Customer Segments">
      <div className="v2-segments-label"><Users size={14} aria-hidden="true" /><strong>Customer Segments</strong></div>
      <div className="v2-segments-grid">
        {CUSTOMER_SEGMENTS.map(seg => {
          const active = filters.segment === seg.key
          return <button key={seg.key} type="button" className={"v2-segment-card" + (active ? " active" : "")}
            title={seg.description} aria-pressed={active} onClick={() => {
              filter("segment", active ? "" : seg.key)
              setOnlyCompletedToday(false)
              selectTab("all")
            }}>
            <span>{seg.label}</span>
            <strong>{segmentCounts[seg.key].toLocaleString("en-IN")}</strong>
          </button>
        })}
        <button type="button" className={"v2-segment-card" + (!filters.segment && scope === "all-db" ? " active" : "")}
          aria-pressed={!filters.segment && scope === "all-db"} onClick={() => {
            filter("segment", "")
            setScope("all-db")
            setOnlyCompletedToday(false)
            selectTab("all")
          }}>
          <span>All Customers</span>
          <strong>{records.length.toLocaleString("en-IN")}</strong>
        </button>
      </div>
    </section>

    {isOwner && showAutomation && (
      <OwnerAutomationPanel
        eligibleCount={dailyPool.length}
        onSelectStaff={(_uid, staffName) => {
          selectMarketer(staffName)
          filter("assignedTo", staffName)
          setScope("all-db")
          selectTab("all")
        }}
      />
    )}

    {isOwner && showPerf && <MarketingPerformancePanel records={records} />}

    {feedback && <p role="status" className="feedback success">{feedback}</p>}
    {error && <p role="alert" className="feedback error">{error}</p>}

    {/* Owner bulk assignment & ownership transfer bar */}
    {isOwner && selectedIds.size > 0 && (
      <section className="v2-bulk-bar" aria-label="Bulk assignment">
        <strong>{selectedIds.size} selected</strong>
        <Select aria-label="Assign selected to" value={bulkAssignee} onChange={e => setBulkAssignee(e.target.value)}>
          <option value="">Assign / transfer to…</option>
          {(staffDirectory.length > 0 ? staffDirectory.filter(m => m.active).map(m => m.name) : FOLLOW_UP_PEOPLE).map(n => <option key={n} value={n}>{n}</option>)}
          <option value="__other__">Other — type name</option>
          <option value="__unassign__">Unassign</option>
        </Select>
        {bulkAssignee === "__other__" && (
          <input className="control v2-custom-marketer" placeholder="Person name" value={bulkCustom}
            onChange={e => setBulkCustom(e.target.value)} />
        )}
        <Button type="button" size="sm" disabled={busy} onClick={() => void applyBulkAssign()}>Assign</Button>
        {bulkAssignee && bulkAssignee !== "__other__" && (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
            const target = bulkAssignee === "__unassign__"
              ? null
              : staffDirectory.find(m => m.name === bulkAssignee)
            if (bulkAssignee !== "__unassign__" && !target) {
              setError("Select an existing staff account to transfer permanent ownership.")
              return
            }
            if (!window.confirm(`Transfer permanent ownership of ${selectedIds.size} customer(s) to ${target?.name ?? "Unassigned"}?`)) return
            setBusy(true); setError("")
            void transferCustomerOwnershipApi([...selectedIds], target?.id ?? null)
              .then(() => loadNeonWorkspace())
              .then(next => {
                commit(next)
                setFeedback(`Transferred ownership of ${selectedIds.size} customer(s) to ${target?.name ?? "Unassigned"}.`)
                setSelectedIds(new Set())
              })
              .catch(p => setError(messageOf(p)))
              .finally(() => setBusy(false))
          }}>Transfer Ownership</Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>Clear Selection</Button>
      </section>
    )}

    <section className="panel report-panel follow-up-report v2-table-panel">
      <Tabs value={tab} onValueChange={value => {
        if (onlyCompletedToday) setOnlyCompletedToday(false)
        selectTab(value as Tab)
      }}>
        <div className="tabs-heading">
          <TabsList variant="line" aria-label="Follow-up status">
            {tabs.map(([key, label]) => (
              <TabsTrigger value={key} key={key}>{label}<span className="tab-count">{tabCounts[key]}</span></TabsTrigger>
            ))}
          </TabsList>
        </div>

        <div className="table-tools follow-up-filters">
          <Field label="Quick Search"><SearchField value={filters.search} label="Search name, mobile or city" onChange={v => filter("search", v)} /></Field>
          <Field label="Priority">
            <Select aria-label="Priority" value={filters.priority} onChange={e => filter("priority", e.target.value)}>
              <option value="">All priorities</option>
              {PRIORITY_LEVELS.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
            </Select>
          </Field>
          <Field label="Assigned To">
            <Select aria-label="Assigned To" value={filters.assignedTo} onChange={e => filter("assignedTo", e.target.value)}>
              <option value="">All assignees</option>
              <option value="__unassigned__">Unassigned</option>
              {marketers.map(m => <option key={m} value={m}>{m}</option>)}
            </Select>
          </Field>
          <Button type="button" variant="outline" aria-expanded={more} aria-controls="more-follow-up-filters" onClick={() => setMore(!more)}>
            <SlidersHorizontal />More Filters{activeFilterCount > 0 && <span className="tab-count">{activeFilterCount}</span>}
          </Button>
          {(customerId || activeFilterCount > 0 || scope !== "actionable") && (
            <Button type="button" variant="ghost" onClick={clearFilters}>Clear All Filters</Button>
          )}
        </div>

        {more && (
          <div className="table-tools follow-up-more-filters v2-more-grid" id="more-follow-up-filters">
            <Field label="Customer Category">
              <Select value={filters.segment} onChange={e => filter("segment", e.target.value as "" | CustomerSegment)}>
                <option value="">All segments</option>
                {CUSTOMER_SEGMENTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
              </Select>
            </Field>
            <Field label="Follow-up Status">
              <Select value={filters.status} onChange={e => filter("status", e.target.value)}>
                <option value="">All statuses</option>
                {FOLLOW_UP_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </Select>
            </Field>
            <Field label="Follow-up Reason">
              <Select value={filters.reason} onChange={e => filter("reason", e.target.value)}>
                <option value="">All reasons</option>
                {REASONS.map(r => <option key={r} value={r}>{r}</option>)}
              </Select>
            </Field>
            <Field label="Follow-up By">
              <Select value={filters.person} onChange={e => filter("person", e.target.value)}>
                <option value="">All persons</option>
                {marketers.map(m => <option key={m} value={m}>{m}</option>)}
                <option value="missing">Not recorded</option>
              </Select>
            </Field>
            <Field label="Communication Method">
              <Select value={filters.method} onChange={e => filter("method", e.target.value)}>
                <option value="">All methods</option>
                {COMMUNICATION_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                <option value="missing">Not recorded</option>
              </Select>
            </Field>
            <Field label="Financial Year">
              <Select value={filters.fy} onChange={e => filter("fy", e.target.value)}>
                <option value="">All FYs</option>
                {fyOptions.map(y => <option key={y} value={String(y)}>{fyLabel(y)}</option>)}
              </Select>
            </Field>
            <Field label="Last Purchase From"><input type="date" className="control" value={filters.lastFrom} onChange={e => filter("lastFrom", e.target.value)} /></Field>
            <Field label="Last Purchase To"><input type="date" className="control" value={filters.lastTo} onChange={e => filter("lastTo", e.target.value)} /></Field>
            <Field label="Expected Date From"><input type="date" className="control" value={filters.expectedFrom} onChange={e => filter("expectedFrom", e.target.value)} /></Field>
            <Field label="Expected Date To"><input type="date" className="control" value={filters.expectedTo} onChange={e => filter("expectedTo", e.target.value)} /></Field>
            <Field label="Next Follow-up From"><input type="date" className="control" value={filters.nextFrom} onChange={e => filter("nextFrom", e.target.value)} /></Field>
            <Field label="Next Follow-up To"><input type="date" className="control" value={filters.nextTo} onChange={e => filter("nextTo", e.target.value)} /></Field>
            <Field label="Min Days Overdue"><input type="number" min={0} className="control" value={filters.overdueMin} onChange={e => filter("overdueMin", e.target.value)} /></Field>
            <Field label="Max Days Overdue"><input type="number" min={0} className="control" value={filters.overdueMax} onChange={e => filter("overdueMax", e.target.value)} /></Field>
            {isOwner && <>
              <Field label="Min Purchase Value (₹)"><input type="number" min={0} className="control" value={filters.valueMin} onChange={e => filter("valueMin", e.target.value)} /></Field>
              <Field label="Max Purchase Value (₹)"><input type="number" min={0} className="control" value={filters.valueMax} onChange={e => filter("valueMax", e.target.value)} /></Field>
            </>}
            <Field label="Purchased Product">
              <Select value={filters.product} onChange={e => filter("product", e.target.value)}>
                <option value="">Any product</option>
                {productOptions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label="Contacted Status">
              <Select value={filters.contacted} onChange={e => filter("contacted", e.target.value)}>
                <option value="">Any</option>
                <option value="yes">Contacted</option>
                <option value="no">Not Contacted</option>
              </Select>
            </Field>
            <Field label="Mobile Available">
              <Select value={filters.hasMobile} onChange={e => filter("hasMobile", e.target.value)}>
                <option value="">Any</option>
                <option value="yes">Available</option>
                <option value="no">Missing</option>
              </Select>
            </Field>
            <Field label="Email Available">
              <Select value={filters.hasEmail} onChange={e => filter("hasEmail", e.target.value)}>
                <option value="">Any</option>
                <option value="yes">Available</option>
                <option value="no">Missing</option>
              </Select>
            </Field>
            <Field label="Verification Status">
              <Select value={filters.verification} onChange={e => filter("verification", e.target.value)}>
                <option value="">All statuses</option>
                {VERIFICATION_STATUSES.map(vs => <option key={vs} value={vs}>{VERIFICATION_LABELS[vs]}</option>)}
              </Select>
            </Field>
            <Field label="Callback Timing">
              <Select value={filters.callback} onChange={e => filter("callback", e.target.value)}>
                <option value="">All timings</option>
                <option value="overdue">Overdue</option>
                <option value="today">Due today</option>
                <option value="upcoming">Upcoming</option>
                <option value="none">No callback</option>
              </Select>
            </Field>
          </div>
        )}

        <div className="follow-up-results">
          <p ref={results} tabIndex={-1} aria-live="polite">
            {matches.length.toLocaleString("en-IN")} {matches.length === 1 ? "matching customer" : "matching customers"}
            {filters.segment ? ` · Segment: ${CUSTOMER_SEGMENTS.find(s => s.key === filters.segment)?.label}` : scope === "actionable" ? " · Actionable queue" : ""}
          </p>
          {customerId && (
            <div className="inline-actions">
              <span className="filter-indicator">{recordMap.get(customerId)?.account.customer.name ?? "Customer"}</span>
              <Button variant="ghost" size="sm" onClick={() => setParams({ tab }, { replace: true })}>Clear customer</Button>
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
                emptyContent={<Empty detail="No customers match the selected queue and filters." />}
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
        defaultMarketer={effectiveMarketer}
        entry={drawer.entry}
        onClose={close}
        onSaved={() => setFeedback("Follow-up saved to " + drawerRec.account.customer.name + "’s permanent history.")}
      />
    )}

    {isOwner && showConfig && (
      <FollowUpV2ConfigDialog onClose={() => setShowConfig(false)} onSaved={msg => setFeedback(msg)} />
    )}
  </>
}
