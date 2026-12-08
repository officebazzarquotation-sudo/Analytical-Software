import type { ColumnDef } from "@tanstack/react-table"
import { useLayoutEffect, useRef } from "react"
import { Download, Layers3, Package, Repeat2, ShoppingBag, UsersRound } from "lucide-react"
import { Link, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, Panel, SearchField, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DataTable } from "@/components/tables/data-table"
import { PeriodFilter } from "@/components/filters/period-filter"
import { ContributionChart, MetricTrend } from "@/components/charts/sales-charts"
import { DataFreshness } from "@/components/data-freshness"
import { monthInfo, monthKeys } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { categorySummaries, productFilters, productMonths, productSummaries, productTotals, productTransactions, reportingWindows } from "@/services/product-analytics"
import { downloadCsv } from "@/utils/csv"
import { groupBy } from "@/utils/group-by"
import { ActivityTable, Growth, ProductSalesTable } from "./product-components"
import { RankedList, categoryUrl, productUrl } from "./product-links"
import { ProductMaster } from "./product-master"

const views = [
  ["overview", "Overview"], ["products", "Product-wise Analysis"], ["categories", "Category-wise Analysis"],
  ["activity", "Purchase Activity"], ["master", "Product Master"],
] as const
const activityViews = [
  ["all", "All Purchase Activities"], ["regular", "Regular Purchases"], ["expected", "Purchase Expected"],
  ["follow-up", "Follow-up Required"], ["requirement", "Requirement-Based Purchases"], ["insufficient", "Insufficient History"],
] as const
type CategoryRow = ReturnType<typeof categorySummaries>[number]

export function ProductAnalysis() {
  const { state, overview, period, date, today } = useDemo()
  const [params, setParams] = useSearchParams()
  const latestParams = useRef(params)
  useLayoutEffect(() => { latestParams.current = params }, [params])
  const tab = views.find(([id]) => id === params.get("tab"))?.[0] ?? "overview"
  const category = params.get("category") ?? ""
  const product = params.get("product") ?? ""
  const customer = params.get("customer") ?? ""
  const activityFilter = params.get("activity") ?? "all"
  const scope = params.get("scope") ?? "all"
  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(latestParams.current)
    if (value) next.set(key, value)
    else next.delete(key)
    latestParams.current = next
    setParams(next, { replace: true })
  }

  const transactions = productTransactions(state)
  const filtered = productFilters(transactions, category, product, customer)
  const start = transactions.reduce<string | undefined>((first, row) => !first || row.date < first ? row.date : first, undefined)
  const { current, comparison, previous, from, end } = reportingWindows(filtered, period, state.coverage.items, today, start)
  const products = productSummaries(current, comparison, previous)
  const sold = products.filter(row => row.occasions > 0)
  const categories = categorySummaries(current, comparison, previous)
  const totals = productTotals(current)
  const months = productMonths(current, from, end)
  const metrics = [
    ["Total Products Sold", totals.products, Package], ["Total Product Categories Sold", totals.categories, Layers3],
    ["Total Product Sales Value", inr(totals.value), ShoppingBag], ["Customers Purchasing", totals.customers, UsersRound],
    ["Repeat Purchase Products", sold.filter(row => row.repeat).length, Repeat2],
  ] as const
  const rank = sold.map(row => ({ name: row.product.name, to: productUrl(row.product.id), value: inr(row.value) }))
  const contribution = categories.filter(row => row.value > 0).map(row => ({
    name: row.category.name, value: row.value, to: categoryUrl(row.category.id),
  }))
  const comparisonNote = !period.month && !period.from && !period.to
    ? "Growth compares the last two complete covered months in the selected year."
    : "Growth compares the selected days with the preceding period of equal length."
  const categoryColumns: ColumnDef<CategoryRow>[] = [
    { header: "Category Name", accessorFn: row => row.category.name, cell: ({ row }) =>
      <Link className="table-link" to={categoryUrl(row.original.category.id)}>{row.original.category.name}</Link> },
    { header: "Products Sold", accessorKey: "products" },
    { header: "Product Sales Value", accessorKey: "value", cell: ({ row }) => inr(row.original.value) },
    { header: "Customers Purchased", accessorKey: "customers" },
    { header: "Purchase Occasions", accessorKey: "occasions" },
    { header: "Sales Contribution", accessorKey: "share", cell: ({ row }) => (row.original.share * 100).toFixed(1) + "%" },
    { header: "Sales Growth", accessorKey: "growth", cell: ({ row }) => <Growth value={row.original.growth} /> },
  ]
  const categorySeries = categories.filter(row => row.occasions > 0)
  const trendByCategory = groupBy(current, row => row.category.id)
  const categoryMonths = monthKeys(from, end).map(month => ({ ...monthInfo(month), ...Object.fromEntries(
    categorySeries.map(row => [row.category.id, (trendByCategory.get(row.category.id) ?? [])
      .filter(entry => entry.date.startsWith(month)).reduce((sum, entry) => sum + entry.item.amountPaise, 0)]),
  ) }))
  const selectedCategory = state.categories.find(entry => entry.id === category)
  const buyers = [...groupBy(current, row => row.customer.id).values()].map(rows => ({
    name: rows[0].customer.name, to: "/customers/" + rows[0].customer.id + "?tab=products",
    sales: productTotals(rows).value,
  })).sort((a, b) => b.sales - a.sales)
  const windowItems = new Set(current.map(row => row.item.id))
  const activities = overview.flatMap(row => row.purchase.filter(entry => entry.entries.some(line => windowItems.has(line.item.id)) &&
    (scope === "all" || entry.scope === scope) &&
    (activityFilter === "all" ||
      (activityFilter === "regular" && entry.cycle !== null) ||
      (activityFilter === "expected" && entry.status === "Purchase expected") ||
      (activityFilter === "follow-up" && (entry.overdue || entry.review || (entry.scope === "Category" && entry.decline))) ||
      (activityFilter === "requirement" && ["Requirement-based", "Durable"].includes(entry.pattern)) ||
      (activityFilter === "insufficient" && entry.status === "Insufficient history")))
    .map(entry => ({ ...entry, customer: row.customer, recommendation: entry.scope === "Category" && entry.decline
      ? entry.recommendation + " Category sales have also declined." : entry.recommendation })))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.customer.name.localeCompare(b.customer.name))
  const master = state.products.filter(row => (!category || row.categoryId === category) &&
    row.normalizedName.includes(product.trim().toLowerCase()))

  function exportProducts() {
    downloadCsv("ob-product-sales.csv", [
      ["Product Name", "Category", "Purchasing Nature", "Quantity Sold", "Unit", "Product Sales Value (INR)",
        "Customers", "Purchase Occasions", "Last Sold Date", "Sales Trend (%)"],
      ...sold.map(row => [row.product.name, row.category.name, row.product.nature, row.quantity, row.product.unit ?? "",
        row.value / 100, row.customers, row.occasions, row.last ?? "", row.growth === null ? "" : (row.growth * 100).toFixed(2)]),
    ])
  }

  return <>
    <PageHeader title="Product Analysis" description="Analyse product sales, customer purchasing patterns and repeat purchase opportunities."
      actions={tab === "products" && <Button onClick={exportProducts} disabled={!sold.length}><Download /> Export CSV</Button>} />
    <div className="filter-panel report-filters">
      {tab !== "master" && <PeriodFilter />}
      <div className="secondary-filters">
        <Field label="Product category"><Select value={category} onChange={event => setFilter("category", event.target.value)}>
          <option value="">All categories</option>{state.categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select></Field>
        <Field label="Product"><SearchField label="Search products" value={product} onChange={value => setFilter("product", value)} /></Field>
        {tab !== "master" && <Field label="Customer"><SearchField value={customer} onChange={value => setFilter("customer", value)} /></Field>}
      </div>
    </div>
    {tab !== "master" && <>
      <DataFreshness scope="items" />
      <div className="metric-grid product-metrics">{metrics.map(([label, result, Icon]) =>
        <section className="metric" key={label}><div className="metric-head"><h2>{label}</h2>
          <span className="metric-icon tone-blue"><Icon size={16} /></span></div><strong className="metric-number">{result}</strong></section>)}</div>
    </>}
    <Tabs value={tab} onValueChange={value => setFilter("tab", value)}>
      <div className="tabs-heading panel analytics-tabs"><TabsList variant="line" aria-label="Product views">
        {views.map(([id, label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
      </TabsList></div>

      <TabsContent value="overview">
        <div className="analytics-grid">
          <Panel title="Product sales trend" description="Monthly value from matched invoice item lines">
            <MetricTrend data={months} series={[{ key: "value", name: "Product sales value" }]} label="Monthly product sales value" money />
          </Panel>
          <Panel title="Sales contribution by category">
            <ContributionChart entries={contribution} label="Sales contribution by product category" amountLabel="Product sales" />
          </Panel>
          <Panel title="Top 10 products by sales value"><RankedList rows={rank.slice(0, 10)} /></Panel>
          <Panel title="Frequently purchased products" description="Most customer purchase dates">
            <RankedList rows={[...sold].sort((a, b) => b.occasions - a.occasions).slice(0, 5).map(row => ({
              name: row.product.name, to: productUrl(row.product.id), value: row.occasions + " occasions",
            }))} />
          </Panel>
          <Panel title="Recently sold products"><RankedList rows={[...sold].sort((a, b) => (b.last ?? "").localeCompare(a.last ?? "")).slice(0, 5).map(row => ({
            name: row.product.name, to: productUrl(row.product.id), value: date(row.last),
          }))} /></Panel>
          <Panel title="Products with declining sales" description={comparisonNote}><RankedList
            empty="No decline of 25% or more with a comparable sales period."
            rows={products.filter(row => row.growth !== null && row.growth <= -0.25).sort((a, b) => a.growth! - b.growth!).slice(0, 5).map(row => ({
              name: row.product.name, to: productUrl(row.product.id), value: (row.growth! * 100).toFixed(1) + "%",
            }))} /></Panel>
        </div>
      </TabsContent>

      <TabsContent value="products">
        <Panel title="Product sales" description={comparisonNote + " A dash means no comparable baseline."}>
          <ProductSalesTable rows={sold} />
        </Panel>
      </TabsContent>

      <TabsContent value="categories">
        <Panel title={selectedCategory?.name ?? "Category sales"} description={comparisonNote + " A dash means no comparable baseline."}
          action={selectedCategory && <Link className="text-link" to={categoryUrl(selectedCategory.id, "products")}>View products</Link>}>
          <DataTable data={categories} columns={categoryColumns} caption="Category sales" />
        </Panel>
        <div className="analytics-grid">
          <Panel title="Monthly category sales">
            <MetricTrend data={categoryMonths} series={categorySeries.map(row => ({ key: row.category.id, name: row.category.name }))} label="Monthly category sales trend" money />
          </Panel>
          <Panel title="Sales contribution by category">
            <ContributionChart entries={contribution} label="Sales contribution by product category" amountLabel="Product sales" />
          </Panel>
        </div>
        {selectedCategory && <Panel title="Customers purchasing this category" description="Ranked by product sales value for the selected period">
          <RankedList rows={buyers.map(row => ({ ...row, value: inr(row.sales) }))} />
        </Panel>}
      </TabsContent>

      <TabsContent value="activity">
        <Panel title="Purchase activity" description="Filters select customers and purchases. Recommendations use each customer’s purchase history.">
          <div className="table-tools">
            <Field label="Activity filter"><Select value={activityFilter} onChange={event => setFilter("activity", event.target.value)}>
              {activityViews.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
            </Select></Field>
            <Field label="Purchase level"><Select value={scope} onChange={event => setFilter("scope", event.target.value)}>
              <option value="all">Products and categories</option><option>Product</option><option>Category</option>
            </Select></Field>
          </div>
          <ActivityTable rows={activities} />
        </Panel>
      </TabsContent>

      <TabsContent value="master"><Panel title="Product master"><ProductMaster products={master} /></Panel></TabsContent>
    </Tabs>
  </>
}
