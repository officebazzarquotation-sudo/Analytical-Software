import { useCallback, useMemo, useRef, useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useSearchParams } from "react-router-dom"
import { AlarmClock, CalendarClock, CalendarDays, CircleCheck, Copy, Pencil, PhoneCall, SlidersHorizontal, ClipboardList } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { Empty, Field, PageHeader, SearchField, Select } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { callbackFilter, completedTodayRows, followUpQueues, type FollowUpRow } from "@/domain/follow-ups/follow-ups"
import { COMMUNICATION_METHODS, FOLLOW_UP_PEOPLE, FOLLOW_UP_STATUSES, RESPONSES } from "@/domain/types"
import { REASONS } from "@/domain/products/types"
import { followUpTabs as tabs, responseWorkflow } from "@/domain/follow-ups/workflow"
import { MethodLabel } from "./contact-attribution"
import { FollowUpWorkspace, type WorkspaceEntry } from "./follow-up-action"
import { presentReasons } from "./follow-up-reasons"
import { FollowUpCoverage } from "./follow-up-coverage"

const emptyFilters = { search: "", reason: "", response: "", status: "", person: "", method: "", callback: "", lastContact: "" }
type Tab = typeof tabs[number][0]
const callbackOptions = [["", "All dates"], ["today", "Due today"], ["overdue", "Overdue"], ["upcoming", "Upcoming"], ["none", "No callback scheduled"]] as const
const priority = { overdue: 0, today: 1, none: 2, upcoming: 3 }

export function FollowUpReport() {
  const { overview, date, state, today } = useDemo()
  const [params, setParams] = useSearchParams()
  const [filters, setFilters] = useState(emptyFilters)
  const [more, setMore] = useState(false)
  const [onlyCompletedToday, setOnlyCompletedToday] = useState(false)
  const [feedback, setFeedback] = useState("")
  const [drawer, setDrawer] = useState<{ id: string; entry: WorkspaceEntry }>()
  const trigger = useRef<HTMLElement>(null)
  const results = useRef<HTMLParagraphElement>(null)
  const customerId = params.get("customer")
  const tab = tabs.find(([key]) => key === params.get("tab"))?.[0] ?? (customerId ? "all" : "to-contact")
  const accounts = useMemo(() => new Map(overview.map(account => [account.customer.id, account])), [overview])
  const rows = useMemo(() => overview.filter(account => !customerId || account.customer.id === customerId)
    .map(account => account.followUp)
    .sort((a, b) => priority[callbackFilter(a, today)] - priority[callbackFilter(b, today)] ||
      (a.callbackDue && b.callbackDue ? (a.nextDate ?? "").localeCompare(b.nextDate ?? "") : 0) ||
      b.activity.overdue - a.activity.overdue), [overview, today, customerId])
  const queues = useMemo(() => followUpQueues(rows), [rows])
  const completed = useMemo(() => completedTodayRows(rows, state.followUps, today), [rows, state.followUps, today])
  const people = useMemo(() => [...new Set<string>([...FOLLOW_UP_PEOPLE, ...state.followUps.flatMap(event => event.followUpBy ? [event.followUpBy] : [])])], [state.followUps])
  const matches = useMemo(() => {
    const term = filters.search.trim().toLowerCase()
    return (onlyCompletedToday && tab === "completed" ? completed : queues[tab]).filter(row => {
      const attempt = row.currentInteraction
      return row.customer.name.toLowerCase().includes(term) &&
        (!filters.reason || (row.tab === "completed" ? row.allReasons : row.reasons).some(reason => reason.kind === filters.reason)) &&
        (!filters.response || filters.response === (row.latestResponse ?? "not-contacted")) &&
        (!filters.status || filters.status === row.status) &&
        (!filters.person || filters.person === (attempt?.followUpBy ? "person:" + attempt.followUpBy : "missing")) &&
        (!filters.method || filters.method === (attempt?.communicationMethod ?? "missing")) &&
        (!filters.callback || filters.callback === callbackFilter(row, today)) &&
        (!filters.lastContact || filters.lastContact === attempt?.contactDate)
    })
  }, [filters, queues, completed, onlyCompletedToday, tab, today])
  const secondary = [filters.person && (filters.person === "missing" ? "Person not recorded" : filters.person.slice(7)),
    filters.method === "missing" ? "Method not recorded" : filters.method,
    filters.response === "not-contacted" ? "Not contacted" : filters.response, filters.status,
    callbackOptions.find(([key]) => key && key === filters.callback)?.[1],
    filters.lastContact && "Last contact " + date(filters.lastContact), onlyCompletedToday && "Completed today"].filter(Boolean)
  const cards = [
    { title: "To Contact", count: queues["to-contact"].length, icon: PhoneCall, tab: "to-contact" },
    { title: "Due Today", count: queues.all.filter(row => callbackFilter(row, today) === "today").length, icon: CalendarClock, tab: "all", callback: "today" },
    { title: "Overdue Callbacks", count: queues.all.filter(row => callbackFilter(row, today) === "overdue").length, icon: AlarmClock, tab: "all", callback: "overdue" },
    { title: "Quotation & Order", count: queues["quotation-order"].length, icon: ClipboardList, tab: "quotation-order" },
    { title: "Scheduled", count: queues.scheduled.length, icon: CalendarDays, tab: "scheduled" },
    { title: "Completed Today", count: completed.length, icon: CircleCheck, tab: "completed", completed: true },
  ] as const

  function filter(key: keyof typeof filters, value: string) { setFilters(previous => ({ ...previous, [key]: value })) }
  function selectTab(value: Tab) {
    const next = new URLSearchParams(params)
    next.set("tab", value)
    setParams(next, { replace: true })
  }
  function clearFilters() {
    setFilters(emptyFilters)
    setOnlyCompletedToday(false)
    if (customerId) setParams({ tab }, { replace: true })
  }
  const open = useCallback((row: FollowUpRow, entry: WorkspaceEntry, element: HTMLElement) => {
    trigger.current = element
    setDrawer({ id: row.customer.id, entry })
  }, [])
  function close() {
    setDrawer(undefined)
    requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : results.current)?.focus({ preventScroll: true }))
  }
  const copyMobile = useCallback(async (mobile: string) => {
    try { await navigator.clipboard.writeText(mobile); setFeedback("Mobile number copied.") }
    catch { setFeedback("Select the mobile number to copy it manually.") }
  }, [])

  const columns = useMemo<ColumnDef<FollowUpRow>[]>(() => [
    { header: "Customer", accessorFn: row => row.customer.name, cell: ({ row: { original: row } }) => {
      const mobiles = row.customer.mobileNumbers ?? []
      return <div className="follow-up-customer">
        <button type="button" className="table-link" aria-haspopup="dialog" onClick={event => open(row, "record", event.currentTarget)}>{row.customer.name}</button>
        {mobiles.length ? <span className="follow-up-mobile">{mobiles[0]}
          <Button variant="ghost" size="icon-xs" aria-label={"Copy " + mobiles[0] + " for " + row.customer.name}
            title="Copy mobile number" onClick={() => void copyMobile(mobiles[0])}><Copy /></Button>
          {mobiles.length > 1 && <small title="Additional mobile numbers available in the workspace">+{mobiles.length - 1}</small>}
        </span> : <small className="cell-note">Mobile number missing</small>}
      </div>
    } },
    { header: "Follow-up Reason", id: "reason", cell: ({ row: { original: row } }) => {
      const active = new Set((row.tab === "completed" ? row.allReasons : row.reasons).map(reason => reason.id))
      const reasons = presentReasons(row, accounts.get(row.customer.id)?.purchase ?? []).filter(reason => active.has(reason.reason.id))
      const label = reasons.length > 1 ? "+" + (reasons.length - 1) + " more reasons" : "View details"
      return <div className="follow-up-reason">
        <strong>{reasons[0]?.label ?? (row.currentInteraction ? "Customer communication" : "No active reason")}</strong>
        <small className="cell-note">Last purchase {date(row.activity.last)}</small>
        <button type="button" className="text-link" aria-haspopup="dialog" aria-label={label + " for " + row.customer.name}
          onClick={event => open(row, "reasons", event.currentTarget)}>{label}</button>
      </div>
    } },
    { header: "Last Contact", accessorFn: row => row.currentInteraction?.contactDate ?? "", cell: ({ row: { original: row } }) => {
      const attempt = row.currentInteraction
      return attempt ? <div className="follow-up-contact">
        <strong>{date(attempt.contactDate)} · {attempt.response}</strong>
        <small className="cell-note">{attempt.followUpBy ?? "Not recorded"}{attempt.communicationMethod && <> · <MethodLabel method={attempt.communicationMethod} /></>}</small>
      </div> : <span className="cell-note">Not contacted</span>
    } },
    { header: "Next Action", id: "next", cell: ({ row: { original: row } }) => {
      const timing = callbackFilter(row, today)
      const response = row.latestResponse
      const next = row.tab === "completed" ? "Task completed" : row.tab === "scheduled" ? "Scheduled callback" :
        !response || (row.callbackDue && response === "Sufficient stock") ? "Contact customer" :
          (row.callbackDue && response === "Requirement expected") || response === "No requirement" ? "Check customer requirement" : responseWorkflow[response].action
      return <div className="follow-up-next">
        <strong>{next}</strong>
        {timing !== "none" && <small className={row.callbackDue ? "callback-flag" : "cell-note"}>
          {timing === "overdue" ? "Overdue · " : timing === "today" ? "Due today · " : ""}{date(row.nextDate)}
        </small>}
      </div>
    } },
    { header: "Action", id: "action", cell: ({ row: { original: row } }) => <span className="follow-up-edit">
      <Button aria-label="Update Follow-up" aria-haspopup="dialog" type="button" variant="outline" size="icon-sm" onClick={event => open(row, "record", event.currentTarget)}><Pencil aria-hidden="true" /></Button>
      <span className="follow-up-edit-tooltip" aria-hidden="true">Update Follow-up</span>
    </span> },
  ], [accounts, copyMobile, date, open, today])
  const drawerRow = drawer && accounts.get(drawer.id)?.followUp
  const filterKey = JSON.stringify([tab, customerId, filters, onlyCompletedToday])
  const statusConflict = Boolean(filters.status && tab !== "all" && (
    (tab === "scheduled" && filters.status !== "Scheduled") || (tab === "completed" && filters.status !== "Completed") ||
    (tab === "to-contact" && filters.status !== "Pending") || ((tab === "in-progress" || tab === "quotation-order" || tab === "complaint") && filters.status !== "Contacted")
  ))
  return <>
    <PageHeader title="Follow-up Management" description="Manage daily customer communication, purchasing requirements and scheduled callbacks." />
    <FollowUpCoverage />
    <section className="follow-up-summary" aria-label="Daily work summary">
      {cards.map(({ title, count, icon: Icon, tab: destination, ...options }) => {
        const callback = "callback" in options ? options.callback : ""
        const closed = "completed" in options
        return <button key={title} className="follow-up-summary-card" type="button" aria-pressed={destination === tab && filters.callback === callback && onlyCompletedToday === closed} onClick={() => {
          selectTab(destination); filter("callback", callback); setOnlyCompletedToday(closed)
        }}><Icon size={17} aria-hidden="true" /><span><span>{title}</span><strong>{count}</strong></span></button>
      })}
    </section>
    {feedback && <p role="status" className="feedback success">{feedback}</p>}
    <section className="panel report-panel follow-up-report">
      <Tabs value={tab} onValueChange={value => {
        if (onlyCompletedToday) setOnlyCompletedToday(false)
        selectTab(value as Tab)
      }}>
        <div className="tabs-heading"><TabsList variant="line" aria-label="Follow-up status">{tabs.map(([key, label]) =>
          <TabsTrigger value={key} key={key}>{label}<span className="tab-count">{queues[key].length}</span></TabsTrigger>)}</TabsList></div>
        <div className="table-tools follow-up-filters">
          <Field label="Customer Search"><SearchField value={filters.search} onChange={value => filter("search", value)} /></Field>
          <Field label="Follow-up Reason"><Select aria-label="Follow-up Reason" value={filters.reason} onChange={event => filter("reason", event.target.value)}>
            <option value="">All reasons</option>{REASONS.map(reason => <option key={reason}>{reason}</option>)}
          </Select></Field>
          <Button type="button" variant="outline" aria-expanded={more} aria-controls="more-follow-up-filters" onClick={() => setMore(!more)}>
            <SlidersHorizontal />More Filters{secondary.length > 0 && <span className="tab-count">{secondary.length}</span>}
          </Button>
          {(customerId || onlyCompletedToday || Object.values(filters).some(Boolean)) && <Button type="button" variant="ghost" onClick={clearFilters}>Clear Filters</Button>}
        </div>
        {more && <div className="table-tools follow-up-more-filters" id="more-follow-up-filters">
          <Field label="Follow-up By"><Select aria-label="Follow-up By" value={filters.person} onChange={event => filter("person", event.target.value)}>
            <option value="">All persons</option>{people.map(person => <option key={person} value={"person:" + person}>{person}</option>)}<option value="missing">Not recorded</option>
          </Select></Field>
          <Field label="Communication Method"><Select aria-label="Communication Method" value={filters.method} onChange={event => filter("method", event.target.value)}>
            <option value="">All methods</option>{COMMUNICATION_METHODS.map(method => <option key={method}>{method}</option>)}<option value="missing">Not recorded</option>
          </Select></Field>
          <Field label="Customer Response"><Select aria-label="Customer Response" value={filters.response} onChange={event => filter("response", event.target.value)}>
            <option value="">All responses</option><option value="not-contacted">Not contacted</option>{RESPONSES.map(response => <option key={response}>{response}</option>)}
          </Select></Field>
          <Field label="Follow-up Status"><Select aria-label="Follow-up Status" value={filters.status} onChange={event => filter("status", event.target.value)}>
            <option value="">All statuses</option>{FOLLOW_UP_STATUSES.map(status => <option key={status}>{status}</option>)}
          </Select></Field>
          <Field label="Callback Date"><Select aria-label="Callback Date" value={filters.callback} onChange={event => filter("callback", event.target.value)}>
            {callbackOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select></Field>
          <Field label="Last Contact Date"><input type="date" className="control" aria-label="Last Contact Date" value={filters.lastContact}
            max={today} onChange={event => filter("lastContact", event.target.value)} /></Field>
        </div>}
        <div className="follow-up-results">
          <p ref={results} tabIndex={-1} aria-live="polite">{matches.length} {onlyCompletedToday ? (matches.length === 1 ? "completed task" : "completed tasks")
            : (matches.length === 1 ? "matching customer" : "matching customers")}</p>
          {customerId && <div className="inline-actions"><span className="filter-indicator">{accounts.get(customerId)?.customer.name ?? "Unknown customer"}</span>
            <Button variant="ghost" size="sm" onClick={() => setParams({ tab }, { replace: true })}>Clear customer</Button></div>}
          {!more && secondary.map((label, index) => <span className="filter-indicator" key={index}>{label}</span>)}
        </div>
        {tabs.map(([key, label]) => <TabsContent value={key} key={key}>
          {tab === key && <DataTable key={filterKey} data={matches} columns={columns} caption={label + " follow-ups"} preservePage
            emptyContent={<Empty detail={statusConflict ? label + " cannot include follow-ups with status " + filters.status + "." : "No customers match the selected filters."} />} />}
        </TabsContent>)}
      </Tabs>
    </section>
    {drawer && drawerRow && <FollowUpWorkspace key={drawer.id} row={drawerRow} entry={drawer.entry} onClose={close}
      onSaved={() => setFeedback("Follow-up saved to " + drawerRow.customer.name + "’s history.")} />}
  </>
}
