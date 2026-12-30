import { ArrowRight, CalendarDays, FileText, IndianRupee, Package, ReceiptIndianRupee, UsersRound, Wallet } from "lucide-react"
import { Link } from "react-router-dom"
import { useMemo, useState } from "react"
import { useDemo } from "@/app/demo-provider"
import { Empty, PageHeader, Panel, Select, Status } from "@/components/common"
import { DataFreshness } from "@/components/data-freshness"
import { PeriodFilter } from "@/components/filters/period-filter"
import { GroupContribution, SalesTrend } from "@/components/charts/sales-charts"
import { kolkataDate } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import type { AmountType } from "@/domain/types"
import { REPORT_TYPES } from "@/domain/products/types"
import { dashboardSummary } from "@/services/dashboard"
import { categoryUrl, productUrl, RankedList } from "@/pages/products/product-links"
import { FollowUpAction } from "@/pages/follow-ups/follow-up-action"
import { operationalTabs } from "@/domain/follow-ups/workflow"
import { useReasonPresentation } from "@/pages/follow-ups/follow-up-reasons"

function ViewReport({ to, children }: { to: string; children: string }) {
  return <Link className="text-link panel-link" to={to}>{children} <ArrowRight size={15} /></Link>
}

function RequirementRow({ row }: { row: ReturnType<typeof dashboardSummary>["productRequirements"][number] }) {
  const active = new Set(row.reasons.map(reason => reason.id))
  const reason = useReasonPresentation(row).find(({ reason }) => active.has(reason.id) &&
    (reason.kind === "Product Requirement" || reason.kind === "Category Requirement"))
  return <li><div>
    <Link className="table-link" to={"/follow-ups?tab=" + row.tab + "&customer=" + encodeURIComponent(row.customer.id)}>{row.customer.name}</Link>
    {reason && <small className="cell-note">{reason.label}</small>}
  </div></li>
}

export function Dashboard() {
  const { state, overview, period, date, today } = useDemo()
  const [amount, setAmount] = useState<AmountType>("gross")
  const [feedback, setFeedback] = useState("")
  const summary = useMemo(() => dashboardSummary(state, overview, period, today), [state, overview, period, today])
  const { bounds, totals, months, followUps, latestImport } = summary
  const amountName = { gross: "Gross Sales", gst: "GST Amount", net: "Net Sales" }[amount]
  const partial = months.filter(month => month[amount] !== null && month.coverageNote).map(month => month.short)
  const unavailable = months.filter(month => month[amount] === null).map(month => month.short)
  const tiles = [
    { label: "Gross Sales", value: inr(totals.gross), help: "Invoice gross", key: "gross", icon: IndianRupee, tone: "blue" },
    { label: "GST Amount", value: inr(totals.gst), help: "State, central and integrated", key: "gst", icon: ReceiptIndianRupee, tone: "violet" },
    { label: "Net Sales", value: inr(totals.net), help: "Total billed amount", key: "net", icon: Wallet, tone: "green" },
    { label: "Total Invoices", value: totals.invoiceCount, help: "Distinct invoices", key: "invoiceCount", icon: FileText, tone: "blue" },
    { label: "Unique Customers", value: totals.customerCount, help: "Customers billed", key: "customerCount", icon: UsersRound, tone: "cyan" },
    { label: "Products Sold", value: summary.productsSold, help: "Distinct products on verified lines", key: "productsSold", icon: Package, tone: "amber" },
  ]

  return <div className="dashboard">
    <PageHeader title="Dashboard" description="Overview of sales performance, product performance and customer activity."
      actions={<span className="snapshot"><CalendarDays size={16} /> Invoice coverage through {date(state.coverage.invoice || null)}</span>} />

    <section className="filter-panel dashboard-period" aria-label="Dashboard reporting period">
      <PeriodFilter compact resetLabel="Clear Filters" />
      <p className="dashboard-note">Reporting period <strong>{date(bounds.from)} – {date(bounds.to)}</strong></p>
    </section>

    <div className="metric-grid" aria-label="Selected period summary">
      {tiles.map(({ label, value, help, key, icon: Icon, tone }) => <section className="metric" key={key}>
        <div className="metric-head"><h2>{label}</h2><span className={"metric-icon tone-" + tone}><Icon size={16} /></span></div>
        <strong className="metric-number" data-metric={key}>{typeof value === "number" ? value.toLocaleString("en-IN") : value}</strong>
        <span className="metric-foot">{help}</span>
      </section>)}
    </div>

    <div className="dashboard-grid">
      <Panel title="Sales Performance" description="Monthly invoice sales in the reporting period"
        action={<Select aria-label="Dashboard chart amount" value={amount} onChange={e => setAmount(e.target.value as AmountType)}>
          <option value="gross">Gross Sales</option><option value="gst">GST Amount</option><option value="net">Net Sales</option>
        </Select>}>
        <SalesTrend months={months} amount={amount} label={"Monthly " + amountName} showCoverage />
        <div className="dashboard-panel-footer">
          <div className="dashboard-note">
            {partial.length > 0 && <p>Partial data: {partial.join(", ")}</p>}
            {unavailable.length > 0 && <p>No confirmed value: {unavailable.join(", ")}</p>}
          </div>
          <ViewReport to="/sales">View Sales Analysis</ViewReport>
        </div>
      </Panel>

      <Panel title="Sales by Customer Group" description={amountName + " by alphabetical group"}>
        <GroupContribution groups={summary.groups} amount={amount} />
      </Panel>

      <Panel title="Follow-up Overview" description={"Callback queue for " + date(today)}
        action={<ViewReport to="/follow-ups">View Follow-up Management</ViewReport>}>
        <dl className="dashboard-queue" aria-label="Follow-up counts">
          {operationalTabs.map(([key, label]) => <div key={key}>
            <dt><Link className="text-link" to={"/follow-ups?tab=" + key}>{label}</Link></dt>
            <dd data-queue={key}>{followUps[key].length}</dd>
          </div>)}
        </dl>
        {feedback && <p role="status" className="feedback success">{feedback}</p>}
        {followUps.immediate.length === 0 ? <Empty title="No immediate follow-ups" detail="Scheduled callbacks enter this queue when due." /> :
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Immediate follow-ups">
            <table className="data-table attention-table">
              <caption className="sr-only">Immediate follow-ups</caption>
              <thead><tr><th scope="col">Customer</th><th scope="col">Mobile Number</th><th scope="col">Follow-up Reason</th>
                <th scope="col">Status</th><th scope="col">Action</th></tr></thead>
              <tbody>{followUps.immediate.slice(0, 5).map(rec => {
                const { customer } = rec.account
                return <tr key={customer.id}>
                  <td><Link className="table-link" to={"/customers/" + customer.id}>{customer.name}</Link></td>
                  <td>{customer.mobileNumbers?.length
                    ? customer.mobileNumbers.map(number => <div key={number}>{number}</div>) : "Not available"}</td>
                  <td><div className="follow-up-reason">
                    <strong>{rec.primaryReasonLabel}</strong>
                    <FollowUpAction row={rec.account.followUp} record={rec} entry="reasons" reasonLabel="View details" />
                  </div></td>
                  <td><Status>{rec.status}</Status></td>
                  <td><FollowUpAction row={rec.account.followUp} record={rec} onSaved={() => setFeedback("Follow-up saved for " + customer.name + ".")} /></td>
                </tr>
              })}</tbody>
            </table>
          </div>}
      </Panel>

      <Panel title="Customer Activity" description={overview.length + " monitored customers across historical invoices"}
        action={<ViewReport to="/customers">View Customer Analysis</ViewReport>}>
        <p className="dashboard-note dashboard-queue-note"><span>As of {date(summary.assessedThrough || null)}</span> · Confirmed invoice coverage</p>
        <div className="dashboard-activity">
          {summary.activity.map(({ status, count }) => {
            const content = <><span>{status === "Insufficient data" ? "Insufficient Data" : status + " Customers"}</span>
              <strong>{count}</strong></>
            return status === "Insufficient data"
              ? <div key={status} data-activity={status}>{content}</div>
              : <Link key={status} data-activity={status} to={"/customers?status=" + status.toLowerCase()}>{content}</Link>
          })}
        </div>
      </Panel>
    </div>

    <section className="product-performance" aria-label="Product Performance">
      <div className="panel-heading product-performance-heading">
        <div><h2>Product Performance</h2><p>Product Sales Value from verified invoice items</p></div>
        <ViewReport to="/products">View Product Analysis</ViewReport>
      </div>
      {summary.itemCoverageIncomplete && <p className="feedback info">Item detail coverage is incomplete or unavailable for part of this period.
        {summary.missingItems > 0 && " Invoices awaiting verified item details: " + summary.missingItems + "."}</p>}
      <div className="analytics-grid analytics-thirds">
        <Panel title="Top 5 Products"><RankedList rows={summary.products.map(row => ({
          name: row.product.name, to: productUrl(row.product.id), value: inr(row.value), detail: row.category.name,
        }))} /></Panel>
        <Panel title="Top Product Categories"><RankedList rows={summary.categories.map(row => ({
          name: row.category.name, to: categoryUrl(row.category.id), value: inr(row.value), detail: (row.share * 100).toFixed(1) + "% of Product Sales Value",
        }))} /></Panel>
        <Panel title="Product Purchase Requirements" description="Customers in the immediate queue">
          {summary.productRequirements.length > 0
            ? <ul className="analytics-rank">{summary.productRequirements.slice(0, 5).map(row =>
                <RequirementRow key={row.customer.id} row={row} />)}</ul>
            : <Empty detail="No product purchase requirements need immediate attention." />}
        </Panel>
      </div>
    </section>

    <section aria-label="Report coverage and imports">
      <DataFreshness />
      <p className="dashboard-note">Most recent successful import: {latestImport
        ? REPORT_TYPES[latestImport.reportType] + " · " + date(kolkataDate(new Date(latestImport.importedAt)))
        : "None recorded"}</p>
    </section>
  </div>
}
