import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { ArrowLeft, Download } from "lucide-react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Empty, Field, PageHeader, Panel, SearchField, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { MetricTrend } from "@/components/charts/sales-charts"
import { DataFreshness } from "@/components/data-freshness"
import { PeriodFilter } from "@/components/filters/period-filter"
import { DataTable } from "@/components/tables/data-table"
import { InvoiceDetails } from "@/components/tables/invoice-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatDays, periodBounds } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { unclassifiedCategory } from "@/domain/products/types"
import type { Invoice } from "@/domain/types"
import { productQuantity, productTotals, productTransactions, type ProductTransaction } from "@/services/product-analytics"
import { itemCoverage, productMonths } from "@/services/product-report"
import { groupBy } from "@/utils/group-by"
import { downloadCsv } from "@/utils/csv"
import { quantityLabel } from "./product-components"
import { categoryUrl } from "./product-links"
import { purchaseWindow, timingAvailable } from "./product-activity"
import { exportProductTransactions } from "./product-export"

const views = [
  ["overview", "Overview"], ["customers", "Customer-wise Purchases"],
  ["monthly", "Monthly Performance"], ["transactions", "Transaction History"],
] as const

export function ProductDetail() {
  const { id } = useParams()
  const { state, today, period, date, overview } = useDemo()
  const [params, setParams] = useSearchParams()
  const [invoice, setInvoice] = useState<Invoice>()
  const tab = views.find(([value]) => value === params.get("tab"))?.[0] ?? "overview"
  const customerFilter = params.get("customer") ?? ""
  const product = state.products.find(row => row.id === id)
  if (!product) return <><Link className="text-link back-link" to="/products">Back to Product Analysis</Link><Empty title="Product not found" /></>

  const category = state.categories.find(row => row.id === product.categoryId) ?? unclassifiedCategory
  const all = productTransactions(state)
  const history = all.filter(row => row.product.id === product.id && row.date <= today)
  const range = periodBounds(period)
  const current = history.filter(row => row.date >= range.from && row.date <= range.to &&
    row.customer.name.toLowerCase().includes(customerFilter.trim().toLowerCase())).sort((a, b) => b.date.localeCompare(a.date))
  const totals = productTotals(current)
  const coverage = itemCoverage(state, all, today, customerFilter)
  const status = coverage.check(range, current.length)
  const unknown = !current.length && status !== "Complete"
  const cutoff = state.coverage.invoice < state.coverage.items ? state.coverage.invoice : state.coverage.items
  const missingCustomers = new Set(coverage.missing.map(row => row.customerId))
  const monthly = productMonths(current, range, coverage.check, product)
  const purchases = groupBy(current, row => row.customer.id)
  const customers = overview.flatMap(account => {
    const rows = purchases.get(account.customer.id)
    const behaviour = account.purchase.find(row => row.scope === "Product" && row.id === product.id)
    if (!rows || !behaviour) return []
    return [{ customer: account.customer, sales: productTotals(rows), quantity: productQuantity(rows, product),
      behaviour: { ...behaviour, customer: account.customer, reliable: timingAvailable(behaviour.last, cutoff, today, missingCustomers.has(account.customer.id)) } }]
  }).sort((a, b) => b.sales.value - a.sales.value)

  function updateParam(key: string, value: string) {
    setParams(prev => {
      const next = new URLSearchParams(prev)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
  }

  function exportCustomers() {
    downloadCsv("ob-product-customers.csv", [
      ["Customer Name", "Quantity Purchased", "Unit", "Purchase Value (INR)", "Purchase Occasions", "Last Purchase Date",
        "Typical Cycle (Days)", "Window Start", "Window End", "Activity Status"],
      ...customers.map(({ customer, sales, quantity, behaviour }) => [customer.name, quantity ?? "", product?.unit ?? "", sales.value / 100,
        sales.occasions, behaviour.last ?? "", behaviour.reliable ? behaviour.cycle ?? "" : "",
        behaviour.reliable ? behaviour.start ?? "" : "", behaviour.reliable ? behaviour.end ?? "" : "", behaviour.reliable ? behaviour.status : ""]),
    ])
  }

  const customerColumns: ColumnDef<typeof customers[number]>[] = [
    { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) =>
      <Link className="table-link" to={"/customers/" + row.original.customer.id + "?tab=products"}>{row.original.customer.name}</Link> },
    { header: "Quantity Purchased", accessorKey: "quantity", cell: ({ row }) => quantityLabel(row.original.quantity, product) },
    { header: "Purchase Value", accessorFn: row => row.sales.value, cell: ({ row }) => inr(row.original.sales.value) },
    { header: "Purchase Occasions", accessorFn: row => row.sales.occasions },
    { header: "Last Purchase Date", accessorFn: row => row.behaviour.last, cell: ({ row }) => date(row.original.behaviour.last) },
    { header: "Typical Cycle", accessorFn: row => row.behaviour.reliable ? row.behaviour.cycle : null,
      cell: ({ getValue }) => getValue() ? formatDays(Number(getValue())) : "—" },
    { header: "Expected Window", accessorFn: row => row.behaviour.reliable ? row.behaviour.start : null,
      cell: ({ row }) => purchaseWindow(row.original.behaviour, date) },
    { header: "Activity Status", accessorFn: row => row.behaviour.reliable ? row.behaviour.status : "",
      cell: ({ row }) => row.original.behaviour.reliable ? <Status>{row.original.behaviour.status}</Status> : "Timing unavailable" },
  ]
  const monthColumns: ColumnDef<typeof monthly[number]>[] = [
    { header: "Month", accessorKey: "key", cell: ({ row }) => row.original.label },
    { header: "Quantity Sold", accessorKey: "quantity", cell: ({ row }) => quantityLabel(row.original.quantity, product) },
    { header: "Product Sales Value", accessorKey: "value", cell: ({ row }) => row.original.value === null ? "—" : inr(row.original.value) },
    { header: "Unique Purchasing Customers", accessorKey: "customers", cell: ({ row }) => row.original.customers ?? "—" },
    { header: "Purchase Occasions", accessorKey: "occasions", cell: ({ row }) => row.original.occasions ?? "—" },
    { header: "Item Coverage", accessorKey: "status" },
  ]
  const transactionColumns: ColumnDef<ProductTransaction>[] = [
    { header: "Bill Date", accessorKey: "date", cell: ({ row }) => date(row.original.date) },
    { header: "Bill Number", accessorFn: row => row.item.invoiceBillNo, cell: ({ row }) =>
      <button type="button" className="table-link" onClick={() => setInvoice(row.original.invoice)}>{row.original.item.invoiceBillNo}</button> },
    { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) =>
      <Link className="table-link" to={"/customers/" + row.original.customer.id + "?tab=products"}>{row.original.customer.name}</Link> },
    { header: "Quantity", accessorFn: row => row.item.quantity, cell: ({ row }) => quantityLabel(row.original.item.quantity, product) },
    { header: "Rate", accessorFn: row => row.item.ratePaise, cell: ({ row }) => inr(row.original.item.ratePaise) },
    { header: "Product Amount", accessorFn: row => row.item.amountPaise, cell: ({ row }) => inr(row.original.item.amountPaise) },
  ]
  const chart = <MetricTrend data={monthly} series={[{ key: "value", name: "Product sales value" }]} label="Monthly product sales value" money />

  return <div className="product-page">
    <Link className="text-link back-link" to={"/products?tab=products" + (customerFilter ? "&customer=" + encodeURIComponent(customerFilter) : "")}>
      <ArrowLeft size={16} /> Back to Product Analysis</Link>
    <PageHeader title={product.name} description={product.nature + (product.unit ? " · " + product.unit : " · Unit unknown") +
      " · Last sold " + date(productTotals(history).last)}
      actions={<Link className="text-link" to={categoryUrl(category.id)}>{category.name}</Link>} />
    <Tabs value={tab} onValueChange={value => updateParam("tab", value)}>
      <div className="tabs-heading panel analytics-tabs"><TabsList variant="line" aria-label="Product profile">
        {views.map(([value, label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
      </TabsList></div>
      <div className="filter-panel report-filters">
        <PeriodFilter />
        <div className="secondary-filters"><Field label="Customer"><SearchField value={customerFilter}
          onChange={value => updateParam("customer", value)} /></Field></div>
      </div>
      <DataFreshness />
      {status !== "Complete" && <p className="feedback info" role="status">Item coverage is incomplete for the selected period. Figures reflect verified item lines on record.</p>}
      <Panel title="Performance summary" description="Selected reporting period">
        <dl className="profile-metrics analytics-metrics">
          <div><dt>Total quantity sold</dt><dd>{quantityLabel(unknown ? null : productQuantity(current, product), product)}</dd></div>
          <div><dt>Product sales value</dt><dd>{unknown ? "—" : inr(totals.value)}</dd></div>
          <div><dt>Unique purchasing customers</dt><dd>{unknown ? "—" : totals.customers}</dd></div>
          <div><dt>Purchase occasions</dt><dd>{unknown ? "—" : totals.occasions}</dd></div>
          {product.standardRatePaise != null && <div><dt>Standard rate</dt><dd>{inr(product.standardRatePaise)}</dd></div>}
          {product.mrpPaise != null && <div><dt>MRP</dt><dd>{inr(product.mrpPaise)}</dd></div>}
        </dl>
      </Panel>
      <TabsContent value="overview">
        <Panel title="Monthly product sales value">{chart}</Panel>
        <Panel title="Customer purchasing history" description="Totals use the selected period. Purchase timing uses each customer’s verified history."
          action={<Button asChild variant="outline"><Link to={"?tab=customers" + (customerFilter ? "&customer=" + encodeURIComponent(customerFilter) : "")}>View all purchases</Link></Button>}>
          <DataTable data={customers.slice(0, 5)} columns={customerColumns} caption="Leading purchasing customers" tableClassName="product-buyers-table" />
        </Panel>
      </TabsContent>
      <TabsContent value="customers">
        <Panel title="Customer-wise purchases" description="Purchase timing uses all verified customer history."
          action={<Button variant="outline" disabled={!customers.length} onClick={exportCustomers}><Download /> Export CSV</Button>}>
          <DataTable data={customers} columns={customerColumns} caption="Customer-wise purchases" tableClassName="product-buyers-table" />
        </Panel>
      </TabsContent>
      <TabsContent value="monthly">
        <Panel title="Monthly product sales value">{chart}</Panel>
        <Panel title="Monthly performance">
          <DataTable data={monthly} columns={monthColumns} caption="Monthly product performance" tableClassName="product-month-table" pageSize={12} />
        </Panel>
      </TabsContent>
      <TabsContent value="transactions">
        <Panel title="Verified product transactions" action={<Button variant="outline" disabled={!current.length}
          onClick={() => exportProductTransactions(current)}><Download /> Export CSV</Button>}>
          <DataTable data={current} columns={transactionColumns} caption="Verified product transactions" tableClassName="product-transaction-table" />
        </Panel>
      </TabsContent>
    </Tabs>
    <InvoiceDetails invoice={invoice} onClose={() => setInvoice(undefined)} showItems />
  </div>
}
