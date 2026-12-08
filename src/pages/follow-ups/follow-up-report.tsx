import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { Link, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { PageHeader, SearchField, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { cycleLabel } from "@/domain/customer-activity/activity"
import { formatDays } from "@/domain/dates"
import type { FollowUpRow } from "@/domain/follow-ups/follow-ups"
import { FollowUpAction } from "./follow-up-action"
import { DataFreshness } from "@/components/data-freshness"

const tabs = [["pending", "Pending"], ["scheduled", "Scheduled"], ["completed", "Completed"], ["all", "All"]] as const

export function FollowUpReport() {
  const { overview, date } = useDemo()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState("")
  const [feedback, setFeedback] = useState("")
  const customerId = params.get("customer")
  const selected = overview.find(row => row.customer.id === customerId)?.customer
  const tab = tabs.find(([key]) => key === params.get("tab"))?.[0] ?? (customerId ? "all" : "pending")
  const rows = overview.map(row => row.followUp).filter(row => row.visible && (!customerId || row.customer.id === customerId))
    .sort((a, b) => b.activity.overdue - a.activity.overdue)
  const matching = {
    all: rows,
    pending: rows.filter(row => row.immediate),
    scheduled: rows.filter(row => row.status === "Scheduled" && !row.immediate),
    completed: rows.filter(row => row.status === "Completed"),
  }
  const visible = matching[tab].filter(row => row.customer.name.toLowerCase().includes(search.trim().toLowerCase()))
  const columns: ColumnDef<FollowUpRow>[] = [
    { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) => <Link className="table-link" to={"/customers/" + row.original.customer.id}>{row.original.customer.name}</Link> },
    { header: "Follow-up Reasons", id: "reasons", cell: ({ row: { original: item } }) => item.reasons.length ?
      <ul className="follow-up-reasons">{item.reasons.map(reason => <li key={reason.id}><strong>{reason.kind}</strong><span>{reason.detail}</span></li>)}</ul> : "—" },
    { header: "Last Purchase Date", accessorFn: row => row.activity.last, cell: ({ row }) => date(row.original.activity.last) },
    { header: "Purchase Cycle", accessorFn: row => row.activity.cycle, cell: ({ row }) => cycleLabel(row.original.activity.cycle) },
    { header: "Overdue Days", accessorFn: row => row.activity.overdue, cell: ({ row }) => row.original.activity.overdue ? <span className="overdue-pill">{formatDays(row.original.activity.overdue)}</span> : "—" },
    { header: "Last Follow-up", accessorKey: "lastContact", cell: ({ row }) => date(row.original.lastContact) },
    { header: "Next Follow-up Date", accessorKey: "nextDate", cell: ({ row }) => date(row.original.nextDate) },
    { header: "Follow-up Status", accessorKey: "status", cell: ({ row }) => <><Status>{row.original.status}</Status>{row.original.resolvedByPurchase && <small className="cell-note">Purchase alert cleared</small>}</> },
    { header: "Action", id: "action", cell: ({ row }) => <FollowUpAction row={row.original} onSaved={() => setFeedback("Follow-up saved to " + row.original.customer.name + "’s history.")} /> },
  ]

  return <>
    <PageHeader title="Follow-up Report" description="Manage purchase alerts, scheduled callbacks and customer conversations." />
    <DataFreshness />
    {feedback && <p role="status" className="feedback success">{feedback}</p>}
    <section className="panel report-panel">
      <Tabs value={tab} onValueChange={value => {
        const next = new URLSearchParams(params)
        next.set("tab", value)
        setParams(next, { replace: true })
        setFeedback("")
      }}>
        <div className="tabs-heading"><TabsList variant="line" aria-label="Follow-up status">{tabs.map(([key, label]) =>
          <TabsTrigger value={key} key={key}>{label}<span className="tab-count">{matching[key].length}</span></TabsTrigger>)}</TabsList></div>
        <div className="table-tools">
          <SearchField value={search} onChange={setSearch} />
          {customerId && <div className="inline-actions"><span className="filter-indicator">{selected?.name ?? "Unknown customer"}</span>
            <Button variant="ghost" onClick={() => setParams({ tab }, { replace: true })}>Clear customer</Button></div>}
          <span className="table-explainer">{tab === "pending" ? "Includes callbacks due today or earlier." :
            tab === "scheduled" ? "Callbacks scheduled for a future date." :
              tab === "completed" ? "Closed follow-ups and cleared purchase alerts." : "All customers with an alert or follow-up history."}</span>
        </div>
        {tabs.map(([key, label]) => <TabsContent value={key} key={key}>
          {tab === key && <DataTable data={visible} columns={columns} caption={label + " follow-ups"} emptyDetail={
            search ? "Try a different customer name." : "There are no follow-ups in this view."
          } />}
        </TabsContent>)}
      </Tabs>
    </section>
  </>
}
