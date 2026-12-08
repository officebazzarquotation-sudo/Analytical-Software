import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarDays, Clock3, FileText, IndianRupee, PhoneCall, ReceiptIndianRupee, UserRoundCheck, UsersRound, Wallet } from "lucide-react"
import { Link } from "react-router-dom"
import { useState } from "react"
import { useDemo } from "@/app/demo-provider"
import { Empty, PageHeader, Panel, Select } from "@/components/common"
import { PeriodFilter } from "@/components/filters/period-filter"
import { GroupContribution, MonthComparison, SalesTrend } from "@/components/charts/sales-charts"
import { formatDays, periodBounds } from "@/domain/dates"
import { amountLabels, inr, summarizeInvoices } from "@/domain/financial/invoices"
import { compareSales, groupSales, invoicesInPeriod, monthlySales } from "@/domain/financial/reporting"
import type { AmountType } from "@/domain/types"
import { categorySummaries, productSummaries, productTransactions } from "@/services/product-analytics"
import { categoryUrl, productUrl, RankedList } from "@/pages/products/product-links"
import { DataFreshness } from "@/components/data-freshness"

export function Dashboard() {
  const { state, overview, period, date, today } = useDemo()
  const [amountOverride, setAmountOverride] = useState<AmountType>()
  const amount = amountOverride ?? state.settings.amountType
  const invoices = invoicesInPeriod(state.invoices, period)
  const totals = summarizeInvoices(invoices)
  const bounds = periodBounds(period)
  const end = bounds.to < today ? bounds.to : today
  const productRows = productTransactions(state).filter(row => row.date >= bounds.from && row.date <= end)
  const immediate = overview.filter(row => row.followUp.immediate).sort((a, b) => b.activity.overdue - a.activity.overdue)
  const productOpportunities = immediate.flatMap(({ customer, followUp }) => {
    const reasons = followUp.reasons.filter(reason => !reason.id.startsWith("customer:"))
    return reasons.length ? [{
      name: customer.name, to: "/follow-ups?customer=" + customer.id,
      value: reasons.length + (reasons.length === 1 ? " reason" : " reasons"), detail: reasons[0].detail,
    }] : []
  }).slice(0, 5)
  const months = monthlySales(invoices, bounds.from, end)
  const lastMonth = months.at(-1)
  const monthToDate = lastMonth?.key === today.slice(0, 7) ? " · " + lastMonth.short + " month to date" : ""
  const groups = groupSales(state.customers, invoices)
  const active = overview.filter(row => row.activity.status === "Active").length
  const approaching = overview.filter(row => row.activity.approaching).length
  const overdue = overview.filter(row => row.activity.overdue).length
  const monthIndex = months.findLastIndex(month => month.key < today.slice(0, 7))
  const previous = monthIndex > 0 ? months[monthIndex - 1] : null
  const current = monthIndex >= 0 ? months[monthIndex] : null
  const comparison = current && previous && current.invoiceCount > 0 && previous.invoiceCount > 0 && !period.from && !period.to
    ? { current, previous } : null

  const tiles = [
    { label: "Gross Sales", value: inr(totals.gross), help: "Selected period", key: "gross" as const, icon: IndianRupee, tone: "blue" },
    { label: "GST Amount", value: inr(totals.gst), help: "State, central and integrated", key: "gst" as const, icon: ReceiptIndianRupee, tone: "violet" },
    { label: "Net Sales", value: inr(totals.net), help: "Total billed amount", key: "net" as const, icon: Wallet, tone: "green" },
    { label: "Total Invoices", value: totals.invoiceCount.toLocaleString("en-IN"), help: "Invoices in period", key: "invoiceCount" as const, icon: FileText, tone: "blue" },
    { label: "Total Customers", value: totals.customerCount.toLocaleString("en-IN"), help: "Customers billed in period", key: "customerCount" as const, icon: UsersRound, tone: "cyan" },
    { label: "Need Follow-up", value: immediate.length, help: "Ready to contact", icon: PhoneCall, tone: "amber" },
  ]

  return <>
    <PageHeader title="Dashboard" description="Track sales performance and customer follow-ups."
      actions={<span className="snapshot"><CalendarDays size={16} /> As of {date(today)}</span>} />
    <section className="filter-panel" aria-label="Dashboard reporting period">
      <PeriodFilter compact />
    </section>

    <div className="metric-grid" aria-label="Sales and follow-up summary">
      {tiles.map(({ label, value, help, key, icon: Icon, tone }) => {
        const change = comparison && key ? compareSales(comparison.current, comparison.previous, key) : null
        const ChangeIcon = change !== null && change < 0 ? ArrowDownRight : ArrowUpRight
        return <section className="metric" key={label}>
          <div className="metric-head"><h2>{label}</h2><span className={"metric-icon tone-" + tone}><Icon size={16} strokeWidth={1.9} /></span></div>
          <strong className="metric-number" data-metric={key ?? "follow-up"}>{value}</strong>
          {change !== null ? <span className="metric-foot">
            <span className={"metric-change " + (change < 0 ? "negative" : "positive")}><ChangeIcon size={12} />{Math.abs(change).toFixed(1)}%</span>
            <span>{current?.short} vs {previous?.short}</span>
          </span> : <span className="metric-foot">{help}</span>}
        </section>
      })}
    </div>

    <div className="dashboard-grid">
      <Panel title="Monthly sales trend" description={amountLabels[amount] + " sales by invoice month" + monthToDate}
        action={<Select aria-label="Dashboard chart amount" value={amount} onChange={e => setAmountOverride(e.target.value as AmountType)}>
          <option value="net">Net sales</option><option value="gross">Gross sales</option><option value="gst">GST amount</option>
        </Select>}>
        <SalesTrend months={months} amount={amount} />
      </Panel>

      <Panel title="Sales by customer group" description="Contribution by alphabetical group">
        <GroupContribution groups={groups} amount={amount} />
      </Panel>

      <Panel title="Follow-ups needing attention" description="Overdue customers and callbacks ready for contact"
        action={<Link className="text-link panel-link" to="/follow-ups?tab=pending">View report <ArrowRight size={15} /></Link>}>
        {immediate.length === 0 ? <Empty title="No immediate follow-ups" detail="Scheduled callbacks will appear here on their due date." /> :
          <div className="table-scroll">
            <table className="data-table attention-table">
              <caption className="sr-only">Immediate follow-ups</caption>
              <thead><tr><th scope="col">Customer</th><th scope="col">Last purchase</th><th scope="col">Purchase overdue</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
              <tbody>{immediate.slice(0, 5).map(({ customer, activity, followUp }) => <tr key={customer.id}>
                <td><Link className="table-link" to={"/customers/" + customer.id}>{customer.name}</Link></td>
                <td>{date(activity.last)}</td>
                <td>{activity.overdue > 0 ? <span className="overdue-pill">{formatDays(activity.overdue)}</span> : "—"}</td>
                <td className="table-last"><Link className="row-action" aria-label={"Open follow-up for " + customer.name} to={"/follow-ups?tab=pending&customer=" + followUp.customer.id}><ChevronAction /></Link></td>
              </tr>)}</tbody>
            </table>
          </div>}
      </Panel>

      <Panel title="Customer activity" description="Purchase status across all customers">
        <div className="activity-list">
          <Link to="/customers?status=active"><span className="metric-icon tone-green"><UserRoundCheck size={17} /></span><span>Active customers</span><strong>{active}</strong><ChevronAction /></Link>
          <Link to="/customers?status=approaching"><span className="metric-icon tone-amber"><Clock3 size={17} /></span><span>Approaching purchase</span><strong>{approaching}</strong><ChevronAction /></Link>
          <Link to="/customers?status=overdue"><span className="metric-icon tone-red"><PhoneCall size={17} /></span><span>Purchase overdue</span><strong>{overdue}</strong><ChevronAction /></Link>
        </div>
      </Panel>

      <Panel title="Month-wise sales comparison" description="Gross and net sales for the reporting period" className="dashboard-wide">
        <MonthComparison months={months} />
      </Panel>
    </div>
    <section className="product-performance" aria-label="Product Performance">
      <div className="panel-heading product-performance-heading">
        <div><h2>Product Performance</h2><p>Product sales for the selected period and current follow-up opportunities.</p></div>
        <Link className="text-link panel-link" to="/products">View Product Analysis <ArrowRight size={15} /></Link>
      </div>
      <DataFreshness />
      <div className="analytics-grid analytics-thirds">
        <Panel title="Top 5 products"><RankedList rows={productSummaries(productRows).slice(0, 5).map(row => ({
          name: row.product.name, to: productUrl(row.product.id), value: inr(row.value),
        }))} /></Panel>
        <Panel title="Top product categories"><RankedList rows={categorySummaries(productRows).slice(0, 5).map(row => ({
          name: row.category.name, to: categoryUrl(row.category.id), value: inr(row.value),
        }))} /></Panel>
        <Panel title="Product purchase opportunities"><RankedList rows={productOpportunities} empty="No product purchase recommendations need immediate attention." /></Panel>
      </div>
    </section>
  </>
}

function ChevronAction() {
  return <ArrowRight size={15} aria-hidden="true" />
}
