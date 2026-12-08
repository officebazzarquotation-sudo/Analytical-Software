import { useState } from "react"
import { ArrowLeft, MapPin } from "lucide-react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Empty, PageHeader, Panel, Status } from "@/components/common"
import { SalesTrend } from "@/components/charts/sales-charts"
import { InvoiceTable } from "@/components/tables/invoice-table"
import { cycleLabel } from "@/domain/customer-activity/activity"
import { formatDays } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { monthlySales } from "@/domain/financial/reporting"
import type { CustomerOverview } from "@/services/selectors"
import { FollowUpAction } from "@/pages/follow-ups/follow-up-action"
import { DataFreshness } from "@/components/data-freshness"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { purchaseActivity } from "@/domain/products/activity"
import { categorySummaries, productSummaries } from "@/services/product-analytics"
import { ActivityTable, ProductSalesTable } from "@/pages/products/product-components"
import { categoryUrl } from "@/pages/products/product-links"

const profileTabs = [
  ["overview", "Overview"], ["sales", "Sales History"], ["products", "Products Purchased"],
  ["activity", "Purchase Activity"], ["follow-ups", "Follow-up History"],
] as const

export function CustomerDetail() {
  const { id } = useParams()
  const { overview } = useDemo()
  const selected = overview.find(row => row.customer.id === id)

  return <>
    <Link to="/customers" className="text-link back-link"><ArrowLeft size={16} /> Back to customers</Link>
    {selected ? <CustomerProfile key={selected.customer.id} row={selected} /> :
      <Empty title="Customer not found" detail="Open the customer directory to choose a customer." />}
  </>
}

function CustomerProfile({ row }: { row: CustomerOverview }) {
  const { state, date, today } = useDemo()
  const [params, setParams] = useSearchParams()
  const tab = profileTabs.find(([id]) => id === params.get("tab"))?.[0] ?? "overview"
  const [saved, setSaved] = useState(false)
  const { customer, invoices, totals, activity, group, followUp } = row
  const from = invoices.reduce((first, { source }) => source.billDate < first ? source.billDate : first, today)
  const months = monthlySales(invoices, from, today)
  const history = state.followUps.filter(event => event.customerId === customer.id).reverse()
    .sort((a, b) => b.contactDate.localeCompare(a.contactDate))
  const categories = categorySummaries(row.transactions)
  const categoryIds = new Set(categories.map(entry => entry.category.id))
  const overall = purchaseActivity(invoices.map(invoice => invoice.source.billDate), state.coverage.invoice, today, "Recurring Consumable")
  const activityRows = [
    { ...overall, id: customer.id, name: "Overall purchases", scope: "Customer" as const, customer },
    ...row.purchase.map(item => ({ ...item, customer, recommendation: item.scope === "Category" && item.decline
      ? item.recommendation + " Category sales have also declined." : item.recommendation })),
  ]

  const profileOverview =
    <section className="panel profile-overview" aria-label="Customer overview">
      <div className="profile-identity"><span className="customer-avatar">{customer.name.split(" ").slice(0, 2).map(word => word[0]).join("")}</span>
        <div><strong>{customer.name}</strong><span><MapPin size={13} /> {customer.city} <span className="middot">·</span> Group {group}</span></div>
        <Status>{activity.status}</Status></div>
      <dl className="profile-metrics">
        <div><dt>Total historical purchases</dt><dd>{inr(totals.net)}</dd></div>
        <div><dt>Invoices</dt><dd>{totals.invoiceCount}</dd></div>
        <div><dt>Last purchase</dt><dd>{date(activity.last)}</dd></div>
        <div><dt>Normal purchase cycle</dt><dd>{cycleLabel(activity.cycle)}</dd></div>
        <div><dt>Expected next purchase</dt><dd>{date(activity.expected)}</dd></div>
        <div><dt>Days since last purchase</dt><dd>{activity.since ?? "—"}</dd></div>
      </dl>
      {activity.overdue > 0 && <p className="profile-overdue"><span className="overdue-pill">{formatDays(activity.overdue)} overdue</span> <span>Since {date(activity.expected)}</span></p>}
      {activity.status === "Insufficient data" && <p className="profile-overdue">A purchase cycle requires at least three distinct purchase dates.</p>}
    </section>

  function conversationHistory(recent = false) {
    return <Panel title={recent ? "Recent follow-ups" : "Follow-up history"} description={followUp.nextDate ? "Next callback " + date(followUp.nextDate) : "Recorded customer conversations"}
        action={recent && <Link className="text-link" to="?tab=follow-ups">View history</Link>}>
      {history.length === 0 ? <Empty title="No conversations yet" detail="Use Update Follow-up to log a conversation." /> :
          <ol className="history-list">
            {(recent ? history.slice(0, 3) : history).map(event => <li key={event.id}>
              <div><strong>{event.response}</strong><Status>{event.status}</Status></div>
              <p className="history-date">{date(event.contactDate)}{event.nextDate && " · Callback " + date(event.nextDate)}</p>
              {event.remarks && <p>{event.remarks}</p>}
            </li>)}
          </ol>}
    </Panel>
  }
  const chart = <Panel title="Monthly purchase trend" description="Historical net purchases">
    <SalesTrend months={months} amount="net" label="Monthly purchase trend" />
  </Panel>

  return <>
    <PageHeader title={customer.name} description="Customer profile and purchase activity"
      actions={<FollowUpAction primary row={followUp} onSaved={() => setSaved(true)} />} />
    {saved && <p className="feedback success" role="status">Follow-up saved to this customer’s history.</p>}
    <Tabs value={tab} onValueChange={value => setParams(value === "overview" ? {} : { tab: value }, { replace: true })}>
      <div className="tabs-heading panel analytics-tabs"><TabsList variant="line" aria-label="Customer profile views">
        {profileTabs.map(([id, label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
      </TabsList></div>
      <TabsContent value="overview">
        <DataFreshness scope="invoice" />
        {profileOverview}
        <div className="detail-grid">{chart}{conversationHistory(true)}</div>
      </TabsContent>
      <TabsContent value="sales">
        {chart}
        <Panel title="Invoice history" description={totals.invoiceCount + " invoices · " + inr(totals.net) + " net purchases"}>
          <InvoiceTable showCustomer={false} invoices={[...invoices].sort((a, b) => b.source.billDate.localeCompare(a.source.billDate))} />
        </Panel>
      </TabsContent>
      <TabsContent value="products">
        <DataFreshness scope="items" />
        <Panel title="Products purchased"><ProductSalesTable rows={productSummaries(row.transactions)} customer /></Panel>
        <Panel title="Category coverage">
          <div className="category-coverage">
            <div><h3>Categories purchased</h3>{categories.length ? <ul>{categories.map(item => <li key={item.category.id}>
              <Link className="table-link" to={categoryUrl(item.category.id)}>{item.category.name}</Link> · {inr(item.value)}
            </li>)}</ul> : <p>No recorded category purchases.</p>}</div>
            <div><h3>Potential cross-selling opportunities</h3>
              <p>These categories have no recorded purchase history. Check fit with the customer.</p>
              <ul>{state.categories.filter(category => !categoryIds.has(category.id)).map(category => <li key={category.id}>{category.name}</li>)}</ul>
              {categoryIds.size === state.categories.length && <p>All categories have recorded purchases.</p>}
            </div>
          </div>
        </Panel>
      </TabsContent>
      <TabsContent value="activity">
        <DataFreshness />
        <Panel title="Purchase activity" description="Flexible review windows for overall account, category and product purchases.">
          <ActivityTable rows={activityRows} showCustomer={false} />
        </Panel>
      </TabsContent>
      <TabsContent value="follow-ups">{conversationHistory()}</TabsContent>
    </Tabs>
  </>
}
