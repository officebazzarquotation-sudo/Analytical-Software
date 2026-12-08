import { useState } from "react"
import { ArrowRight } from "lucide-react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, SearchField, Select, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cycleLabel } from "@/domain/customer-activity/activity"
import { subtractMonths } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { GROUPS } from "@/domain/types"
import type { CustomerOverview } from "@/services/selectors"
import { DataFreshness } from "@/components/data-freshness"

const tabs = [["all", "All Customers"], ["active", "Active"], ["inactive", "Inactive"], ["lapsed", "Lapsed"]] as const

export function Customers() {
  const { overview, date, today, state } = useDemo()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState("")
  const [group, setGroup] = useState("")
  const [months, setMonths] = useState(0)
  const navigate = useNavigate()
  const param = params.get("status")
  const special = param === "approaching" || param === "overdue"
  const tab = tabs.find(([value]) => value === param)?.[0] ?? "all"
  const threshold = subtractMonths(state.coverage.invoice < today ? state.coverage.invoice : today, months)
  const eligible = overview.filter(row => (
    (!group || row.group === group) && row.customer.name.toLowerCase().includes(search.trim().toLowerCase())
    && (!months || Boolean(row.activity.last && row.activity.last <= threshold))
  ))
  const matching = {
    all: eligible, active: eligible.filter(row => row.activity.status === "Active"),
    inactive: eligible.filter(row => row.activity.status === "Inactive"),
    lapsed: eligible.filter(row => row.activity.status === "Lapsed"),
  }
  const rows = special ? eligible.filter(row => param === "overdue" ? row.activity.overdue > 0 : row.activity.approaching) : matching[tab]
  const columns: ColumnDef<CustomerOverview>[] = [
    { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) => <>
      <Link className="table-link" to={"/customers/" + row.original.customer.id}>{row.original.customer.name}</Link>
      <small className="cell-note">{row.original.customer.city}</small>
    </> },
    { header: "Customer Group", accessorKey: "group" },
    { header: "Total Sales", accessorFn: row => row.totals.net, cell: ({ row }) => inr(row.original.totals.net) },
    { header: "Invoice Count", accessorFn: row => row.totals.invoiceCount },
    { header: "Last Purchase Date", accessorFn: row => row.activity.last, cell: ({ row }) => date(row.original.activity.last) },
    { header: "Normal Purchase Cycle", accessorFn: row => row.activity.cycle, cell: ({ row }) => cycleLabel(row.original.activity.cycle) },
    { header: "Expected Next Purchase", accessorFn: row => row.activity.expected, cell: ({ row }) => date(row.original.activity.expected) },
    { header: "Days Since Last Purchase", accessorFn: row => row.activity.since, cell: ({ row }) => row.original.activity.since ?? "—" },
    { header: "Activity Status", accessorFn: row => row.activity.status, cell: ({ row }) => <Status>{row.original.activity.status}</Status> },
    { header: "Action", id: "action", cell: ({ row }) => <Link className="row-action" to={"/customers/" + row.original.customer.id} aria-label={"View " + row.original.customer.name}><ArrowRight size={16} /></Link> },
  ]

  return <>
    <PageHeader title="Customer Analysis" description="Review customer accounts, purchase history and buying patterns." />
    <DataFreshness scope="invoice" />
    <section className="panel report-panel">
      <Tabs value={special ? param : tab} onValueChange={value => setParams(value === "all" ? {} : { status: value }, { replace: true })}>
        <div className="tabs-heading"><TabsList variant="line" aria-label="Customer activity views">
          {tabs.map(([key, label]) => <TabsTrigger value={key} key={key}>{label}<span className="tab-count">{matching[key].length}</span></TabsTrigger>)}
          {special && <TabsTrigger value={param}>{param === "approaching" ? "Approaching purchase" : "Purchase overdue"}<span className="tab-count">{rows.length}</span></TabsTrigger>}
        </TabsList></div>
        <div className="table-tools customer-tools">
          <Field label="Customer"><SearchField value={search} onChange={setSearch} /></Field>
          <Field label="Customer group"><Select value={group} onChange={e => setGroup(e.target.value)}>
            <option value="">All groups</option>{GROUPS.map(value => <option key={value}>{value}</option>)}
          </Select></Field>
          <Field label="No purchase for"><Select value={months} onChange={e => setMonths(Number(e.target.value))}>
            <option value={0}>Any period</option>{[1, 2, 3, 4, 5, 6].map(value => <option value={value} key={value}>{value}+ {value === 1 ? "month" : "months"}</option>)}
          </Select></Field>
        </div>
        <TabsContent value={special ? param : tab} key={special ? param : tab}>
          <DataTable caption="Customers" data={rows} columns={columns} onRowClick={row => navigate("/customers/" + row.customer.id)} />
        </TabsContent>
      </Tabs>
    </section>
  </>
}
