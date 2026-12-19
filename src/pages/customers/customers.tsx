import { useState } from "react"
import { ArrowRight, CircleCheck, Clock, Download, HelpCircle, RotateCcw, TimerOff, UsersRound } from "lucide-react"
import { Link, useSearchParams } from "react-router-dom"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, SearchField, Select, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { PeriodFilter } from "@/components/filters/period-filter"
import { Button } from "@/components/ui/button"
import { cycleLabel } from "@/domain/customer-activity/activity"
import { defaultPeriod } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { GROUPS } from "@/domain/types"
import { DataFreshness } from "@/components/data-freshness"
import { activityViews, customerActivityLabel, customerActivityMatches, customerDirectory, customerReportSales } from "@/services/customer-report"
import { downloadCsv } from "@/utils/csv"
import { CustomerMobiles } from "./customer-mobiles"

const icons = [UsersRound, CircleCheck, Clock, TimerOff, HelpCircle]

export function Customers() {
  const { overview, date, today, state, period, setPeriod } = useDemo()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState("")
  const [group, setGroup] = useState("")
  const [months, setMonths] = useState(0)
  const [mobile, setMobile] = useState("")
  const [feedback, setFeedback] = useState("")
  const param = params.get("status")
  const special = param === "approaching" || param === "overdue"
  const status = param === "insufficient data" ? "insufficient" :
    special || activityViews.some(([value]) => value === param) ? param ?? "all" : "all"
  const asOf = state.coverage.invoice < today ? state.coverage.invoice : today
  const report = customerReportSales(state, period, today)
  const rows = customerDirectory(overview, report, asOf, { search, group, status, mobile, months })
  const buyers = rows.filter(row => Number(row.invoiceCount) > 0).length
  const columns: ColumnDef<typeof rows[number]>[] = [
    { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) =>
      <Link className="table-link" to={"/customers/" + row.original.customer.id}>{row.original.customer.name}</Link> },
    { header: "Mobile Number", accessorFn: row => row.customer.mobileNumbers?.[0] ?? "", cell: ({ row }) =>
      <CustomerMobiles customer={row.original.customer} onFeedback={setFeedback} /> },
    { header: "Total Gross Sales", accessorKey: "gross", cell: ({ row }) => row.original.gross === null ? "—" : inr(row.original.gross) },
    { header: "Invoice Count", accessorKey: "invoiceCount", cell: ({ row }) => row.original.invoiceCount ?? "—" },
    { header: "Last Purchase Date", accessorFn: row => row.activity.last, cell: ({ row }) => date(row.original.activity.last) },
    { header: "Typical Purchase Cycle", accessorFn: row => row.activity.cycle, cell: ({ row }) => row.original.activity.cycle === null ? "—" : cycleLabel(row.original.activity.cycle) },
    { header: "Activity Status", accessorFn: row => row.activity.status, cell: ({ row }) => <Status>{customerActivityLabel(row.original.activity)}</Status> },
    { header: "Action", id: "action", cell: ({ row }) => <Link className="row-action" to={"/customers/" + row.original.customer.id}
      aria-label={"View " + row.original.customer.name}><ArrowRight size={16} /></Link> },
  ]

  function changeStatus(value: string) {
    setParams(value === "all" ? {} : { status: value }, { replace: true })
  }

  function clearFilters() {
    setSearch(""); setGroup(""); setMobile(""); setMonths(0)
    setPeriod(defaultPeriod(state.settings.financialYear))
    changeStatus("all")
  }

  function exportDirectory() {
    downloadCsv("ob-customer-directory-" + report.range.from + "_to_" + report.range.to + ".csv", [
      ["Customer Name", "Customer Group", "Gross Sales (INR)", "Invoice Count", "Last Purchase Date", "Typical Cycle (Days)", "Activity Status"],
      ...rows.map(row => [row.customer.name, row.group, row.gross === null ? "" : row.gross / 100, row.invoiceCount ?? "",
        row.activity.last ? date(row.activity.last) : "", row.activity.cycle ?? "", customerActivityLabel(row.activity)]),
    ])
  }

  return <div className="customer-page">
    <PageHeader title="Customer Analysis" description="Understand customer purchasing behaviour, sales performance and follow-up opportunities."
      actions={<Button disabled={!rows.length} onClick={exportDirectory}><Download /> Export CSV</Button>} />
    <div className="metric-grid customer-metrics">{activityViews.map(([key, label], index) => {
      const Icon = icons[index]
      return <button key={key} type="button" className="metric customer-metric" aria-pressed={status === key} onClick={() => changeStatus(key)}>
        <span className="metric-head"><span>{label}</span><span className="metric-icon tone-blue"><Icon size={16} /></span></span>
        <strong className="metric-number">{overview.filter(row => customerActivityMatches(row.activity, key)).length}</strong>
      </button>
    })}</div>
    <p className="customer-scope">Overall activity assessed through <strong>{date(asOf)}</strong> using all recorded purchase dates.</p>
    <DataFreshness scope="invoice" />

    <div className="filter-panel report-filters customer-directory-filters">
      <PeriodFilter hideReset />
      <div className="secondary-filters">
        <Field label="Customer"><SearchField value={search} onChange={setSearch} /></Field>
        <Field label="Customer group"><Select value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">All groups</option>{GROUPS.map(value => <option key={value}>{value}</option>)}
        </Select></Field>
        <Field label="Activity status"><Select value={status} onChange={e => changeStatus(e.target.value)}>
          <option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
          <option value="lapsed">Lapsed</option><option value="insufficient">Cycle not established</option>
          <option value="approaching">Approaching purchase</option><option value="overdue">Purchase overdue</option>
        </Select></Field>
        <Field label="Mobile availability"><Select value={mobile} onChange={e => setMobile(e.target.value)}>
          <option value="">All customers</option><option value="available">Mobile number available</option><option value="missing">Mobile number not available</option>
        </Select></Field>
        <Field label="No purchase for"><Select value={months} onChange={e => setMonths(Number(e.target.value))}>
          <option value={0}>Any period</option>{[1, 2, 3, 4, 5, 6].map(value => <option value={value} key={value}>{value}+ {value === 1 ? "month" : "months"}</option>)}
        </Select></Field>
        <Button variant="ghost" className="filter-reset" onClick={clearFilters}><RotateCcw /> Clear Filters</Button>
      </div>
    </div>
    <section className="panel">
      <div className="panel-heading"><div><h2>Customer directory</h2>
        <p aria-live="polite">{rows.length} {rows.length === 1 ? "matching customer" : "matching customers"} · {buyers} with recorded invoices
          from {date(report.range.from)} to {date(report.range.to)}.{report.coverage !== "Complete" && " Invoice coverage is incomplete for this period."}</p>
      </div></div>
      {feedback && <p className="customer-feedback" role="status">{feedback}</p>}
      <DataTable caption="Customers" data={rows} columns={columns} tableClassName="customer-directory-table"
        emptyDetail="No customer accounts match these filters." />
    </section>
  </div>
}
