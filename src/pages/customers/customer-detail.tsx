import { useState } from "react"
import { ContactAttribution } from "@/pages/follow-ups/contact-attribution"
import { ArrowLeft } from "lucide-react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Empty, Field, PageHeader, Panel, Select, Status } from "@/components/common"
import { ContributionChart } from "@/components/charts/sales-charts"
import { PeriodFilter } from "@/components/filters/period-filter"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { cycleLabel } from "@/domain/customer-activity/activity"
import { kolkataDate } from "@/domain/dates"
import { amountLabels, inr } from "@/domain/financial/invoices"
import type { AmountType } from "@/domain/types"
import type { CustomerOverview } from "@/services/selectors"
import { FollowUpAction } from "@/pages/follow-ups/follow-up-action"
import { FollowUpReasonDetails, useReasonPresentation } from "@/pages/follow-ups/follow-up-reasons"
import { DataFreshness } from "@/components/data-freshness"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { categorySummaries, productTotals } from "@/services/product-analytics"
import { itemCoverage } from "@/services/product-report"
import { customerActivityExplanation, customerActivityLabel, customerReportSales } from "@/services/customer-report"
import { recordedAmount } from "@/services/sales-analysis"
import { categoryUrl } from "@/pages/products/product-links"
import { timingAvailable } from "@/pages/products/product-activity"
import { CustomerMobiles, EditCustomerMobiles } from "./customer-mobiles"
import { CustomerSalesChart, CustomerSalesHistory } from "./customer-sales"
import { CustomerPurchases } from "./customer-purchases"
import { CustomerPurchaseActivity, type CustomerActivityLevel } from "./customer-activity"

const profileTabs = [
  ["overview", "Overview"], ["sales", "Sales History"], ["products", "Products Purchased"],
  ["activity", "Purchase Activity"], ["follow-ups", "Follow-up History"],
] as const

export function CustomerDetail() {
  const { id } = useParams()
  const { overview } = useDemo()
  const selected = overview.find(row => row.customer.id === id)
  return <div className="customer-page customer-profile">
    <Link to="/customers" className="text-link back-link"><ArrowLeft size={16} /> Back to Customer Analysis</Link>
    {selected ? <CustomerProfile key={selected.customer.id} row={selected} /> :
      <Empty title="Customer not found" detail="Open the customer directory to choose a customer." />}
  </div>
}

function CustomerProfile({ row }: { row: CustomerOverview }) {
  const { state, date, today, period } = useDemo()
  const [params, setParams] = useSearchParams()
  const tab = profileTabs.find(([id]) => id === params.get("tab"))?.[0] ?? "overview"
  const level: CustomerActivityLevel = params.get("level") === "category" ? "category" : params.get("level") === "product" ? "product" : "customer"
  const [feedback, setFeedback] = useState("")
  const [amount, setAmount] = useState<AmountType>(state.settings.amountType)
  const [reference, setReference] = useState("")
  const { customer, invoices, activity, group, followUp } = row
  const reasons = useReasonPresentation(followUp)
  const report = customerReportSales(state, period, today, amount, customer.id)
  const { totals, coverage, range } = report
  const history = state.followUps.filter(event => event.customerId === customer.id).reverse()
    .sort((a, b) => b.contactDate.localeCompare(a.contactDate))
  const firstRecorded = invoices.reduce<string | null>((first, { source }) =>
    source.billDate <= today && (!first || source.billDate < first) ? source.billDate : first, null)
  const recorded = row.transactions.filter(entry => entry.date <= today)
  const transactions = recorded.filter(entry => entry.date >= range.from && entry.date <= range.to)
  const itemTotals = productTotals(transactions)
  const categories = categorySummaries(transactions)
  const historicalCategories = new Set(recorded.map(entry => entry.category.id))
  const item = itemCoverage(state, row.transactions, today, "", customer.id)
  const itemStatus = item.check(range, transactions.length)
  const missingInPeriod = item.missing.some(invoice => invoice.source.billDate >= range.from && invoice.source.billDate <= range.to)
  const asOf = state.coverage.invoice < today ? state.coverage.invoice : today
  const itemCutoff = state.coverage.invoice < state.coverage.items ? state.coverage.invoice : state.coverage.items
  const periodView = tab === "overview" || tab === "sales" || tab === "products"
  const itemView = tab === "overview" || tab === "products" || (tab === "activity" && level !== "customer")
  const invoiceImport = state.imports.find(entry => entry.reportType === "invoice")
  const itemImport = state.imports.find(entry => entry.reportType === "items")

  function updateParam(key: string, value: string) {
    setParams(previous => {
      const next = new URLSearchParams(previous)
      next.set(key, value)
      return next
    }, { replace: true })
  }

  function conversationHistory(recent = false) {
    return <Panel title={recent ? "Recent follow-ups" : "Follow-up history"} description={followUp.nextDate ? "Next callback " + date(followUp.nextDate) : "Recorded customer conversations"}
      action={recent && <Link className="text-link" to="?tab=follow-ups">View history</Link>}>
      {!recent && <p className="customer-panel-note">Latest recorded response: <strong>{followUp.latestResponse ?? "Not contacted"}</strong>
        {followUp.visible && <> · Workflow status <Status>{followUp.status}</Status></>}</p>}
      {history.length === 0 ? <Empty title="No conversations yet" detail="Use Update Follow-up to log a conversation." /> :
        <ol className={recent ? "history-list" : "history-list customer-history"}>{(recent ? history.slice(0, 3) : history).map(event => <li key={event.id}>
          <div><strong>{event.response}</strong><Status>{event.status}</Status></div>
          <p className="history-date">{date(event.contactDate)}{event.nextDate && " · Callback " + date(event.nextDate)}</p>
          <ContactAttribution interaction={event} />
          {event.remarks.length > 160 ? <details><summary>Show remarks</summary><p>{event.remarks}</p></details> : event.remarks && <p>{event.remarks}</p>}
        </li>)}</ol>}
    </Panel>
  }

  const historicalReasons = reasons.filter(({ reason, activity }) => reason.kind !== "New Sales Opportunity" &&
    (!activity || timingAvailable(activity.last, itemCutoff, today, Boolean(item.missing.length))))
  const opportunityReasons = reasons.filter(({ reason }) => reason.kind === "New Sales Opportunity")
  const absentCategories = state.categories.filter(category => !historicalCategories.has(category.id))
  const showItemTotals = itemStatus === "Complete" || transactions.length > 0
  const salesMetrics = (["gross", "gst", "net"] as const).map((amount, i) => {
    const value = recordedAmount(totals[amount], coverage, totals.invoiceCount)
    return { label: ["Gross Sales", "GST Amount", "Net Sales"][i], value: value === null ? "—" : inr(value) }
  })
  const metrics = [
    ...salesMetrics, { label: "Total Invoices", value: recordedAmount(totals.invoiceCount, coverage, totals.invoiceCount) ?? "—" },
    { label: "Distinct Products Purchased", value: showItemTotals ? itemTotals.products : "—" },
    { label: "Product Categories Purchased", value: showItemTotals ? itemTotals.categories : "—" },
  ]

  return <>
    <PageHeader title={customer.name} description="Customer profile and purchase activity"
      actions={<div className="customer-header-actions">
        {followUp.visible && <Button asChild variant="outline"><Link to={"/follow-ups?customer=" + encodeURIComponent(customer.id)}>View Follow-up</Link></Button>}
        <FollowUpAction primary row={followUp} onSaved={() => setFeedback("Follow-up saved to this customer’s history.")} />
      </div>} />
    <section className="panel profile-overview customer-contact" aria-label="Customer contact and activity">
      <div className="profile-identity">
        <div><span>Group {group} · Last purchase {date(activity.last)}</span></div>
        <Status>{customerActivityLabel(activity)}</Status>
      </div>
      <div className="customer-contact-row">
        <div><strong>Mobile numbers</strong><CustomerMobiles customer={customer} onFeedback={setFeedback} /></div>
        <EditCustomerMobiles customer={customer} onSaved={() => setFeedback("Mobile numbers updated.")} />
      </div>
    </section>
    {feedback && <p className="feedback success" role="status">{feedback}</p>}
    <Tabs value={tab} onValueChange={value => updateParam("tab", value)}>
      <div className="tabs-heading panel analytics-tabs"><TabsList variant="line" aria-label="Customer profile views">
        {profileTabs.map(([id, label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
      </TabsList></div>
      {periodView && <div className="filter-panel customer-period">
        <PeriodFilter />
        {tab === "sales" && <Field label="Amount type">
          <Select value={amount} onChange={event => setAmount(event.target.value as AmountType)}>
            {(["gross", "gst", "net"] as const).map(key => <option key={key} value={key}>{amountLabels[key]} Amount</option>)}
          </Select>
        </Field>}
      </div>}
      {tab !== "follow-ups" && <>
        <DataFreshness scope={itemView ? undefined : "invoice"} />
        <p className="customer-import-note">Latest successful invoice import {invoiceImport ? date(kolkataDate(new Date(invoiceImport.importedAt))) : "—"}
          {itemView && <> · Latest successful item import {itemImport ? date(kolkataDate(new Date(itemImport.importedAt))) : "—"}</>}</p>
      </>}
      {periodView && tab !== "sales" && itemStatus !== "Complete" && <p className="feedback info">
        {missingInPeriod ? "Some invoices in the selected period have no verified item details. " : "Item coverage is incomplete for the selected period. "}
        Product figures reflect available verified records.
      </p>}
      {tab === "activity" && itemView && item.missing.length > 0 && <p className="feedback info">
        Some invoices have no verified item details. Purchase timing is unavailable for these item histories.
      </p>}

      <TabsContent value="overview">
        <Panel title="Sales and products purchased" description={"Selected reporting period · " + date(range.from) + " – " + date(range.to) + (coverage !== "Complete" ? " · Incomplete invoice coverage" : "")}>
          <dl className="profile-metrics customer-profile-metrics">{metrics.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </Panel>
        <div className="analytics-grid">
          <CustomerSalesChart report={report} amount={amount} />
          <Panel title="Product category contribution" description="Verified item value in the selected period">
            <ContributionChart entries={categories.filter(entry => entry.value > 0).map(entry => ({
              name: entry.category.name, value: entry.value, to: categoryUrl(entry.category.id) + "&customer=" + encodeURIComponent(customer.name),
            }))} label="Customer product category contribution" amountLabel="Product sales" />
          </Panel>
          <Panel title="Overall customer activity" description={"Assessed through " + date(asOf) + " using historical invoice dates"}>
            <dl className="profile-metrics customer-profile-metrics customer-comparison">
              <div><dt>First recorded purchase</dt><dd>{date(firstRecorded)}</dd></div>
              <div><dt>Last purchase</dt><dd>{date(activity.last)}</dd></div>
              <div><dt>Typical cycle</dt><dd>{activity.cycle === null ? "—" : cycleLabel(activity.cycle)}</dd></div>
              <div><dt>Activity status</dt><dd><Status>{customerActivityLabel(activity)}</Status></dd></div>
            </dl>
            <p className="customer-panel-note">{customerActivityExplanation(activity)}</p>
          </Panel>
          <Panel title="Customer recovery opportunities" description="Purchase and sales signals for employee review.">
            {historicalReasons.length ? <ul className="customer-recovery-list">{historicalReasons.slice(0, 4).map(entry => <li key={entry.reason.id}>{entry.label}</li>)}</ul>
              : <p className="customer-panel-note">No recovery signal in the available history.</p>}
            {followUp.allReasons.length > 0 && <div className="customer-panel-note"><Dialog>
              <DialogTrigger asChild><Button variant="outline" size="sm">View follow-up reasons</Button></DialogTrigger>
              <DialogContent className="detail-dialog">
                <DialogHeader><DialogTitle>Follow-up details</DialogTitle><DialogDescription>{customer.name}</DialogDescription></DialogHeader>
                <ContactAttribution interaction={followUp.currentInteraction} />
                <FollowUpReasonDetails row={followUp} items={reasons} />
              </DialogContent>
            </Dialog></div>}
          </Panel>
          <Panel title="Potential New Sales Opportunities" description="No recorded purchases in these categories. Confirm whether the customer has a requirement.">
            {item.missing.length > 0 && <p className="customer-panel-note">Some invoices lack verified item details, so purchase history may be incomplete.</p>}
            {opportunityReasons.length > 0 && <ul className="customer-recovery-list">{opportunityReasons.map(({ reason }) => <li key={reason.id}>{reason.detail}</li>)}</ul>}
            {absentCategories.length > 0 ? <ul className="customer-opportunity-list">{absentCategories.map(category => <li key={category.id}>{category.name}</li>)}</ul>
              : <p className="customer-panel-note">Verified purchases exist in all current categories.</p>}
          </Panel>
          {conversationHistory(true)}
        </div>
      </TabsContent>
      <TabsContent value="sales">
        <CustomerSalesHistory report={report} amount={amount} reference={reference} setReference={setReference} />
      </TabsContent>
      <TabsContent value="products"><CustomerPurchases transactions={transactions} customer={customer.name} /></TabsContent>
      <TabsContent value="activity">
        <CustomerPurchaseActivity row={row} level={level} setLevel={value => updateParam("level", value)} missingItems={Boolean(item.missing.length)} />
      </TabsContent>
      <TabsContent value="follow-ups">{conversationHistory()}</TabsContent>
    </Tabs>
  </>
}
