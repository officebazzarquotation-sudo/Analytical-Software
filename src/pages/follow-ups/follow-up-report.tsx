import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { Link, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, SearchField, Select, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { Copy } from "lucide-react"
import { kolkataDate } from "@/domain/dates"
import { FollowUpReasonCell } from "./follow-up-reasons"
import { followUpQueues, type FollowUpRow } from "@/domain/follow-ups/follow-ups"
import { FollowUpAction } from "./follow-up-action"
import { DataFreshness } from "@/components/data-freshness"
import { COMMUNICATION_METHODS, FOLLOW_UP_PEOPLE, FOLLOW_UP_STATUSES, RESPONSES } from "@/domain/types"
import { ContactAttribution } from "./contact-attribution"
import { followUpTabs as tabs, responseWorkflow } from "@/domain/follow-ups/workflow"

export function FollowUpReport() {
  const { overview, date, state, today } = useDemo()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState("")
  const [response, setResponse] = useState("")
  const [status, setStatus] = useState("")
  const [person, setPerson] = useState("")
  const [method, setMethod] = useState("")
  const [feedback, setFeedback] = useState("")
  const customerId = params.get("customer")
  const selected = overview.find(row => row.customer.id === customerId)?.customer
  const tab = tabs.find(([key]) => key === params.get("tab"))?.[0] ?? (customerId ? "all" : "to-contact")
  const rows = overview.map(row => row.followUp).filter(row => row.visible && (!customerId || row.customer.id === customerId))
    .sort((a, b) => b.activity.overdue - a.activity.overdue)
  const byTab = followUpQueues(rows)
  const searchTerm = search.trim().toLowerCase()
  const recordedPeople = new Set<string>(FOLLOW_UP_PEOPLE)
  for (const event of state.followUps) if (event.followUpBy) recordedPeople.add(event.followUpBy)
  const visible = byTab[tab].filter(row =>
    row.customer.name.toLowerCase().includes(searchTerm) &&
    (!response || (row.latestResponse ?? "not-contacted") === response) &&
    (!status || row.status === status) &&
    (!person || (row.currentInteraction?.followUpBy ? "person:" + row.currentInteraction.followUpBy : "missing") === person) &&
    (!method || (row.currentInteraction?.communicationMethod ?? "missing") === method),
  )

  const statusConflict = Boolean(status && (
    (tab === "scheduled" && status !== "Scheduled") ||
    (tab === "completed" && status !== "Completed") ||
    (tab === "to-contact" && status !== "Pending") ||
    ((tab === "in-progress" || tab === "quotation-order") && status !== "Contacted")
  ))
  const invoiceImport = state.imports.find(entry => entry.reportType === "invoice")
  const itemImport = state.imports.find(entry => entry.reportType === "items")
  const verifiedBills = new Set(overview.flatMap(row => row.transactions.map(entry => entry.item.invoiceBillNo)))
  const hasMissingItems = state.invoices.some(invoice =>
    invoice.source.billDate <= today && (!customerId || customerId === invoice.customerId) && !verifiedBills.has(invoice.source.billNo))

  function clearFilters() {
    setSearch("")
    setResponse("")
    setStatus("")
    setPerson("")
    setMethod("")
  }

  async function copyMobile(mobile: string, customer: string) {
    try {
      await navigator.clipboard.writeText(mobile)
      setFeedback("Mobile number copied for " + customer + ".")
    } catch {
      setFeedback("Could not copy the mobile number. Select and copy it manually.")
    }
  }

  const columns: ColumnDef<FollowUpRow>[] = [
    { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) => <Link className="table-link" to={"/customers/" + row.original.customer.id}>{row.original.customer.name}</Link> },
    { header: "Mobile Number", id: "mobile", cell: ({ row: { original: { customer } } }) =>
      customer.mobileNumbers?.length ? <ul className="follow-up-mobiles">{customer.mobileNumbers.map(mobile => <li key={mobile}>
        <span>{mobile}</span><Button variant="ghost" size="icon-sm" aria-label={"Copy " + mobile + " for " + customer.name}
          onClick={() => void copyMobile(mobile, customer.name)}><Copy /></Button>
      </li>)}</ul> : <span className="cell-note">Not available</span> },
    { header: "Follow-up Reason", id: "reasons", cell: ({ row }) => <FollowUpReasonCell row={row.original} /> },
    { header: "Last Purchase Date", accessorFn: row => row.activity.last, cell: ({ row }) => date(row.original.activity.last) },
    { header: "Last Follow-up Date", accessorKey: "lastContact", cell: ({ row }) => date(row.original.lastContact) },
    { header: "Last Contact", id: "last-attribution", cell: ({ row }) =>
      <ContactAttribution interaction={row.original.currentInteraction} compact /> },
    { header: "Customer Response", accessorFn: row => row.latestResponse ?? "Not contacted",
      cell: ({ row: { original }, getValue }) => <span className="follow-up-response">{String(getValue())}
        {original.latestResponse && original.immediate && <small className="cell-note">{responseWorkflow[original.latestResponse].action}</small>}
        {!original.latestResponse && original.previousContact && <small className="cell-note">New task · prior history</small>}
      </span> },
    { header: "Follow-up Status", accessorKey: "status", cell: ({ row: { original } }) => <>
      <Status>{original.status}</Status>
      {original.callbackDue && <small className="cell-note">Callback due</small>}
      {original.incompleteInvoiceHistory && <small className="cell-note">Historical invoice coverage incomplete</small>}
    </> },
    { header: "Action", id: "action", cell: ({ row }) => <FollowUpAction row={row.original} onSaved={() => setFeedback("Follow-up saved to " + row.original.customer.name + "’s history.")} /> },
  ]

  return <>
    <PageHeader title="Follow-up Report" description="Manage customer follow-ups, purchasing requirements and scheduled callbacks." />
    <DataFreshness />
    {state.mode === "live" && state.coverageStart?.invoice && <p className="follow-up-coverage">
      Invoice history before {date(state.coverageStart.invoice)} is incomplete. Earlier purchases alone do not trigger overdue customer tasks.
    </p>}
    <p className="follow-up-coverage">Latest successful imports · Invoice Report {invoiceImport ? date(kolkataDate(new Date(invoiceImport.importedAt))) : "—"}
      {" · "}Item-wise Report {itemImport ? date(kolkataDate(new Date(itemImport.importedAt))) : "—"}
      {hasMissingItems && <> · Some invoices have no verified item details.</>}</p>
    {feedback && <p role="status" className="feedback success">{feedback}</p>}
    <section className="panel report-panel follow-up-report">
      <Tabs value={tab} onValueChange={value => {
        const next = new URLSearchParams(params)
        next.set("tab", value)
        setParams(next, { replace: true })
        setFeedback("")
      }}>
        <div className="tabs-heading"><TabsList variant="line" aria-label="Follow-up status">{tabs.map(([key, label]) =>
          <TabsTrigger value={key} key={key}>{label}<span className="tab-count">{byTab[key].length}</span></TabsTrigger>)}</TabsList></div>
        <div className="table-tools follow-up-filters">
          <Field label="Customer Search">
            <SearchField value={search} onChange={setSearch} />
          </Field>
          <Field label="Customer Response">
            <Select value={response} onChange={event => setResponse(event.target.value)}>
              <option value="">All responses</option>
              <option value="not-contacted">Not contacted</option>
              {RESPONSES.map(option => <option key={option}>{option}</option>)}
            </Select>
          </Field>
          <Field label="Follow-up Status">
            <Select value={status} onChange={event => setStatus(event.target.value)}>
              <option value="">All statuses</option>
              {FOLLOW_UP_STATUSES.map(option => <option key={option}>{option}</option>)}
            </Select>
          </Field>
          <Field label="Follow-up By">
            <Select aria-label="Follow-up By" value={person} onChange={event => setPerson(event.target.value)}>
              <option value="">All persons</option>
              {[...recordedPeople].map(name => <option key={name} value={"person:" + name}>{name}</option>)}
              <option value="missing">Not recorded</option>
            </Select>
          </Field>
          <Field label="Communication Method">
            <Select aria-label="Communication Method" value={method} onChange={event => setMethod(event.target.value)}>
              <option value="">All methods</option>
              {COMMUNICATION_METHODS.map(option => <option key={option}>{option}</option>)}
              <option value="missing">Not recorded</option>
            </Select>
          </Field>
          <Button type="button" variant="outline" onClick={clearFilters}>Clear Filters</Button>
        </div>
        <div className="follow-up-results">
          <p aria-live="polite">{visible.length} {visible.length === 1 ? "matching customer" : "matching customers"}</p>
          {customerId && <div className="inline-actions"><span className="filter-indicator">{selected?.name ?? "Unknown customer"}</span>
            <Button variant="ghost" onClick={() => setParams({ tab }, { replace: true })}>Clear customer</Button></div>}
          <span className="table-explainer">{tab === "to-contact" ? "Current tasks awaiting a first attempt." :
            tab === "in-progress" ? "Contact attempts and due callbacks requiring action." :
            tab === "quotation-order" ? "Active quotation and order follow-ups." :
            tab === "scheduled" ? "Callbacks scheduled for a future date." :
              tab === "completed" ? "Explicitly closed current tasks." : "One row per customer with a current task."}</span>
        </div>
        {tabs.map(([key, label]) => <TabsContent value={key} key={key}>
          {tab === key && <DataTable data={visible} columns={columns} caption={label + " follow-ups"}
            emptyContent={<div className="empty">
              <strong>No results</strong>
              <p>{statusConflict
                ? label + " cannot include follow-ups with status " + status + ". Change the status filter or choose another tab."
                : "No customers match the selected filters."}</p>
              <Button type="button" variant="outline" size="sm" onClick={clearFilters}>Clear Filters</Button>
            </div>} />}
        </TabsContent>)}
      </Tabs>
    </section>
  </>
}
