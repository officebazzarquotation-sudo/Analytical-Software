import type { ColumnDef } from "@tanstack/react-table"
import { Download, Layers3, Package, Repeat2, RotateCcw, ShoppingBag, UsersRound } from "lucide-react"
import { Link, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, Panel, SearchField, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DataTable } from "@/components/tables/data-table"
import { PeriodFilter } from "@/components/filters/period-filter"
import { ContributionChart, MetricTrend } from "@/components/charts/sales-charts"
import { DataFreshness } from "@/components/data-freshness"
import { defaultPeriod } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { PURCHASING_NATURES, unclassifiedCategory } from "@/domain/products/types"
import { purchaseRules } from "@/domain/products/activity"
import { productFilters, productRateSummaries, productTotals, productTransactions } from "@/services/product-analytics"
import { categoryMonths, itemCoverage, productReport, type ProductComparison } from "@/services/product-report"
import { groupBy } from "@/utils/group-by"
import { amountLabel, comparisonColumns, ProductSalesTable } from "./product-components"
import { RankedList, productUrl } from "./product-links"
import { isUnclassified, ProductMaster } from "./product-master"
import { ProductRateMetrics, ProductRatesView, RATE_FILTERS, type RateFilter } from "./product-rates"
import { activityStatuses, ProductActivityTable, timingAvailable } from "./product-activity"
import { exportProductActivity, exportProductRates, exportProductReport } from "./product-export"

const views = [
  ["overview", "Overview"], ["products", "Product-wise Analysis"], ["categories", "Category-wise Analysis"],
  ["activity", "Purchase Activity"], ["master", "Product Master"], ["rates", "Product Rate"],
] as const

const CATEGORY_TREND_COLORS = [
  "#60a5fa", // sky blue
  "#34d399", // emerald
  "#fbbf24", // amber
  "#c084fc", // violet
  "#22d3ee", // cyan
  "#fb7185", // rose
  "#fb923c", // orange
  "#94a3b8", // slate
]

type CategoryRow = ReturnType<typeof productReport>["categories"][number]

export function ProductAnalysis() {
  const { state, overview, period, setPeriod, today } = useDemo()
  const [params, setParams] = useSearchParams()
  const tab = views.find(([id]) => id === params.get("tab"))?.[0] ?? "overview"
  const category = params.get("category") ?? ""
  const product = params.get("product") ?? ""
  const customer = params.get("customer") ?? ""
  const nature = params.get("nature") ?? ""
  const categorySearch = params.get("categorySearch") ?? ""
  const activityFilter = params.get("activity") ?? ""
  const scope = params.get("scope") === "Category" ? "Category" : "Product"
  const unclassified = params.get("unclassified") === "yes"
  const rateFilter = (RATE_FILTERS.find(([id]) => id === params.get("rateStatus"))?.[0] ?? "") as RateFilter
  const mode: ProductComparison = params.get("compare") === "previous" ? "previous" : params.get("compare") === "year" ? "year" : "none"
  const periodTab = tab !== "master" && tab !== "activity"
  const comparisonTab = tab === "products" || tab === "categories"
  const compare = comparisonTab && mode !== "none"
  const resetDates = Boolean(period.month || period.from || period.to || period.year !== state.settings.financialYear)

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(window.location.search)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  function clearFilters() {
    const next = new URLSearchParams({ tab })
    setParams(next, { replace: true })
    if (periodTab) setPeriod(defaultPeriod(state.settings.financialYear))
  }

  function categoryLink(id: string, view = "products") {
    const next = new URLSearchParams({ tab: view, category: id })
    if (customer) next.set("customer", customer)
    if (product && tab !== "categories") next.set("product", product)
    if (nature && tab !== "categories") next.set("nature", nature)
    if (compare) next.set("compare", mode)
    return "/products?" + next
  }

  const categories = [...state.categories.filter(row => row.id !== unclassifiedCategory.id), unclassifiedCategory]
  const transactions = productTransactions(state)
  const filtered = productFilters(transactions, category, tab === "categories" ? "" : product, customer)
    .filter(row => (tab === "categories" || !nature || row.product.nature === nature) &&
      (tab !== "categories" || row.category.name.toLowerCase().includes(categorySearch.trim().toLowerCase())))
  const coverage = itemCoverage(state, transactions, today, customer)
  const cutoff = state.coverage.invoice < state.coverage.items ? state.coverage.invoice : state.coverage.items
  const report = productReport(filtered, period, today, coverage.check, compare ? mode : "none", cutoff, tab === "overview")
  const { current, totals, products, range, status } = report
  const sold = products.filter(row => row.occasions > 0)
  const categoryTrend = categoryMonths(current, range, coverage.check)
  const categorySeries = categoryTrend.categories.map((entry, index) => ({
    key: entry.id,
    name: entry.name,
    color: CATEGORY_TREND_COLORS[index % CATEGORY_TREND_COLORS.length],
  }))
  const unknown = status !== "Complete" && !current.length
  const metrics = [
    ["Distinct Products Sold", totals.products, Package], ["Product Categories Sold", totals.categories, Layers3],
    ["Total Product Sales Value", inr(totals.value), ShoppingBag], ["Unique Purchasing Customers", totals.customers, UsersRound],
    ["Repeat Purchase Products", sold.filter(row => row.repeat).length, Repeat2],
  ] as const
  const rank = sold.slice(0, 10).map(row => ({ name: row.product.name, to: productUrl(row.product.id, customer), value: inr(row.value) }))
  const contribution = report.categories.filter(row => row.value > 0).map(row => ({
    name: row.category.name, value: row.value, to: categoryLink(row.category.id),
  }))
  const categoryColumns: ColumnDef<CategoryRow>[] = [
    { header: "Category Name", accessorFn: row => row.category.name, cell: ({ row }) =>
      <Link className="table-link" to={categoryLink(row.original.category.id)}>{row.original.category.name}</Link> },
    { header: "Distinct Products Sold", accessorKey: "products" },
    { header: "Unique Purchasing Customers", accessorKey: "customers" },
    { header: "Product Sales Value", accessorKey: "value", cell: ({ row }) => amountLabel(compare ? row.original.comparison.current : row.original.value) },
    { header: "Purchase Occasions", accessorKey: "occasions" },
    { header: "Sales Contribution", accessorKey: "share", cell: ({ row }) => (row.original.share * 100).toFixed(1) + "%" },
    ...(compare ? comparisonColumns<CategoryRow>() : []),
  ]
  const selectedCategory = categories.find(entry => entry.id === category)
  const buyers = [...groupBy(current, row => row.customer.id).values()].map(rows => ({
    name: rows[0].customer.name, to: "/customers/" + rows[0].customer.id + "?tab=products",
    sales: productTotals(rows).value,
  })).sort((a, b) => b.sales - a.sales)

  const candidateItems = new Set(filtered.filter(row => row.date <= today).map(row => row.item.id))
  const missingCustomers = new Set(coverage.missing.map(row => row.customerId))
  const activities = tab === "activity" ? overview.flatMap(({ customer, purchase }) => purchase
    .filter(entry => entry.scope === scope && entry.entries.some(line => candidateItems.has(line.item.id)))
    .map(entry => ({ ...entry, customer, reliable: timingAvailable(entry.last, cutoff, today, missingCustomers.has(customer.id)) }))
    .filter(entry => !activityFilter || (entry.reliable && entry.status === activityFilter)))
    .sort((a, b) => Number(b.reliable && b.overdue) - Number(a.reliable && a.overdue) || a.customer.name.localeCompare(b.customer.name)) : []
  const master = state.products.filter(row => (!category ||
    (category === unclassifiedCategory.id ? !state.categories.some(group => group.id === row.categoryId && group.id !== category) : row.categoryId === category)) &&
    (!nature || nature === row.nature) && (!unclassified || isUnclassified(row, state.categories)) &&
    row.normalizedName.includes(product.trim().toLowerCase()))
  const allRates = tab === "rates" ? productRateSummaries(master, current, categories, !customer.trim()) : []
  const rateRows = allRates.filter(row => {
    if (rateFilter === "billed") return row.latestRatePaise !== null
    if (rateFilter === "configured") return row.standardRatePaise !== null || row.mrpPaise !== null
    if (rateFilter === "missing") return row.standardRatePaise === null
    if (rateFilter === "below") return row.varianceVsStandardPaise !== null && row.varianceVsStandardPaise < 0
    if (rateFilter === "changed") return row.rateChanged
    return true
  })

  const description = "Analyse product performance, customer purchasing patterns and repeat purchase opportunities."
  const comparisonNote = compare ? "Comparisons require complete item coverage in both periods. N/A indicates an unavailable value." : undefined

  return <div className="product-page">
    <PageHeader title="Product Analysis" description={description}
      actions={(comparisonTab || tab === "activity" || tab === "rates") && (
        <Button disabled={tab === "activity" ? !activities.length : tab === "rates" ? !rateRows.length : !report[tab].length}
          onClick={() => tab === "activity" ? exportProductActivity(activities) : tab === "rates" ? exportProductRates(rateRows) : exportProductReport(report, tab, compare)}>
          <Download /> Export CSV
        </Button>
      )} />
    <Tabs value={tab} onValueChange={value => setFilter("tab", value)}>
      <div className="tabs-heading panel analytics-tabs"><TabsList variant="line" aria-label="Product views">
        {views.map(([id, label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
      </TabsList></div>
      {periodTab && (tab === "rates"
        ? <ProductRateMetrics rows={allRates} />
        : <div className="metric-grid product-metrics">{metrics.map(([label, result, Icon]) =>
          <section className="metric" key={label}><div className="metric-head"><h2>{label}</h2>
            <span className="metric-icon tone-blue"><Icon size={16} /></span></div><strong className="metric-number">{unknown ? "—" : result}</strong></section>)}</div>)}
      <div className={periodTab ? "filter-panel report-filters" : "filter-panel"}>
        {periodTab && <PeriodFilter hideReset />}
        <div className="secondary-filters">
          <Field label="Product category"><Select value={category} onChange={event => setFilter("category", event.target.value)}>
            <option value="">All categories</option>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select></Field>
          {tab !== "categories" ? <Field label="Product"><SearchField label="Search products" value={product} onChange={value => setFilter("product", value)} /></Field>
            : <Field label="Category"><SearchField label="Search categories" value={categorySearch} onChange={value => setFilter("categorySearch", value)} /></Field>}
          {tab !== "master" && <Field label="Customer"><SearchField value={customer} onChange={value => setFilter("customer", value)} /></Field>}
          {tab !== "categories" && <Field label="Purchasing nature"><Select value={nature} onChange={event => setFilter("nature", event.target.value)}>
            <option value="">All purchasing natures</option>{PURCHASING_NATURES.map(item => <option key={item}>{item}</option>)}
          </Select></Field>}
          {comparisonTab && <Field label="Compare with"><Select aria-label="Compare with" value={mode} onChange={event => setFilter("compare", event.target.value)}>
            <option value="none">No comparison</option><option value="previous">Previous comparable period</option>
            <option value="year">Corresponding previous financial year</option>
          </Select></Field>}
          {tab === "master" && <Field label="Classification"><Select value={unclassified ? "yes" : ""} onChange={event => setFilter("unclassified", event.target.value)}>
            <option value="">All classifications</option><option value="yes">Needs classification</option>
          </Select></Field>}
          {tab === "rates" && <Field label="Rate status"><Select value={rateFilter} onChange={event => setFilter("rateStatus", event.target.value)}>
            {RATE_FILTERS.map(([id, label]) => <option key={id || "all"} value={id}>{label}</option>)}
          </Select></Field>}
          {tab === "activity" && <>
            <Field label="Purchase level"><Select value={scope} onChange={event => setFilter("scope", event.target.value)}>
              <option value="Product">Product Level</option><option value="Category">Category Level</option>
            </Select></Field>
            <Field label="Activity status"><Select value={activityFilter} onChange={event => setFilter("activity", event.target.value)}>
              <option value="">All statuses</option>{activityStatuses.map(item => <option key={item}>{item}</option>)}
            </Select></Field>
          </>}
          <Button variant="ghost" className="filter-reset" disabled={!(periodTab && resetDates) && ![...params.keys()].some(key => key !== "tab")}
            onClick={clearFilters}><RotateCcw /> Clear Filters</Button>
        </div>
      </div>
      {tab !== "master" && <DataFreshness />}
      {periodTab && status !== "Complete" && <p className="feedback info" role="status">
        {status === "Future" ? "Item coverage is unavailable for this future period." :
          "Item coverage is incomplete for the selected period. Figures reflect verified item lines on record."}{" "}
        {coverage.missing.some(row => row.source.billDate >= range.from && row.source.billDate <= range.to) &&
          "Some invoices have no verified item details."}
      </p>}

      <TabsContent value="overview">
        <div className="analytics-grid">
          <Panel title="Category sales trend" description="Monthly sales value by category from verified item lines">
            <MetricTrend data={categoryTrend.data} series={categorySeries} label="Monthly sales value by category" money className="category-trend-chart" />
          </Panel>
          <Panel title="Sales contribution by category">
            <ContributionChart entries={contribution} label="Sales contribution by product category" amountLabel="Product sales" />
          </Panel>
          <Panel title="Top 10 products by sales value"><RankedList rows={rank} /></Panel>
          <Panel title="Frequently purchased products" description="Most distinct customer purchase dates">
            <RankedList rows={[...sold].sort((a, b) => b.occasions - a.occasions).slice(0, 5).map(row => ({
              name: row.product.name, to: productUrl(row.product.id, customer), value: row.occasions + " occasions",
            }))} />
          </Panel>
          <Panel title="Products with declining sales" description={period.month || period.from || period.to
            ? "Compares with the previous aligned period where covered." : "Compares the latest two consecutive covered months in the financial year."}>
            <RankedList empty="No decline of 25% or more with a comparable sales period."
              rows={products.flatMap(row => row.comparison.percentage !== null &&
                row.comparison.percentage <= -purchaseRules.declineFraction * 100
                ? [{ name: row.product.name, to: productUrl(row.product.id, customer), percentage: row.comparison.percentage,
                  value: row.comparison.percentage.toFixed(1) + "%" }] : []).sort((a, b) => a.percentage - b.percentage).slice(0, 5)} />
          </Panel>
        </div>
        <p className="sales-note">Repeat purchase products were bought by the same customer on at least two different dates in the selected period.</p>
      </TabsContent>

      <TabsContent value="products">
        <Panel title="Product sales" description={comparisonNote}>
          <ProductSalesTable rows={products} compare={compare} customerFilter={customer}
            categoryLink={id => categoryLink(id, "categories")} footer={<tr>
              <th scope="row" colSpan={4}>Total</th><td>{inr(totals.value)}</td><td>{totals.customers}</td>
              <td>{totals.occasions}</td><td colSpan={compare ? 4 : 1} />
            </tr>} />
        </Panel>
      </TabsContent>

      <TabsContent value="categories">
        <Panel title={selectedCategory?.name ?? "Category sales"} description={comparisonNote}
          action={selectedCategory && <Link className="text-link" to={categoryLink(selectedCategory.id)}>View products</Link>}>
          <DataTable data={report.categories} columns={categoryColumns} caption="Category sales" tableClassName="product-category-table product-sticky"
            emptyDetail="No recorded category sales match these filters." footer={<tr>
              <th scope="row">Total</th><td>{totals.products}</td><td>{totals.customers}</td><td>{inr(totals.value)}</td>
              <td>{totals.occasions}</td><td>{totals.value ? "100%" : "—"}</td>{compare && <td colSpan={3} />}
            </tr>} />
        </Panel>
        <Panel title="Sales contribution by category">
          <ContributionChart entries={contribution} label="Sales contribution by product category" amountLabel="Product sales" />
        </Panel>
      </TabsContent>
      {selectedCategory && comparisonTab && <Panel title="Customers purchasing this category" description="Ranked by recorded product sales value for the selected period">
        <RankedList empty="No customer purchases match these filters." rows={buyers.map(row => ({ ...row, value: inr(row.sales) }))} />
      </Panel>}

      <TabsContent value="activity">
        <Panel title="Purchase activity" description="Uses each customer’s verified purchase history. Recommendations are estimates for follow-up conversations.">
          <ProductActivityTable rows={activities} scope={scope} />
        </Panel>
      </TabsContent>
      <TabsContent value="master"><Panel title="Product master"><ProductMaster products={master} /></Panel></TabsContent>
      <TabsContent value="rates"><ProductRatesView rows={rateRows} customerFilter={customer} /></TabsContent>
    </Tabs>
  </div>
}
