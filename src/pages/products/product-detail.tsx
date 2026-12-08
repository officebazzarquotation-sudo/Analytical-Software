import type { ColumnDef } from "@tanstack/react-table"
import { ArrowLeft } from "lucide-react"
import { Link, useParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Empty, PageHeader, Panel, Status } from "@/components/common"
import { MetricTrend } from "@/components/charts/sales-charts"
import { DataFreshness } from "@/components/data-freshness"
import { PeriodFilter } from "@/components/filters/period-filter"
import { DataTable } from "@/components/tables/data-table"
import { formatDays, periodBounds } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import { productMonths, productQuantity, productSummaries, productTransactions } from "@/services/product-analytics"
import { quantityLabel } from "./product-components"
import { categoryUrl } from "./product-links"

export function ProductDetail() {
  const { id } = useParams()
  const { state, today, period, date, overview } = useDemo()
  const product = state.products.find(row => row.id === id)
  if (!product) return <><Link className="text-link back-link" to="/products">Back to Product Analysis</Link><Empty title="Product not found" /></>

  const category = state.categories.find(row => row.id === product.categoryId)
  const all = productTransactions(state).filter(row => row.product.id === product.id && row.date <= today)
  const { from, to } = periodBounds(period)
  const end = to < today ? to : today
  const current = all.filter(row => row.date >= from && row.date <= end)
  const totals = productSummaries(current)[0]
  const last = productSummaries(all)[0]?.last ?? null
  const monthly = productMonths(current, from, end).map(month => ({
    ...month, quantity: productQuantity(current.filter(row => row.date.startsWith(month.key)), product),
  }))
  const customers = overview.flatMap(account => {
    const behaviour = account.purchase.find(row => row.scope === "Product" && row.id === product.id)
    const sales = productSummaries(current.filter(row => row.customer.id === account.customer.id))[0]
    if (!sales || !behaviour) return []
    return [{ customer: account.customer, sales, behaviour }]
  }).sort((a, b) => b.sales.value - a.sales.value)
  const columns: ColumnDef<typeof customers[number]>[] = [
    { header: "Customer Name", accessorFn: row => row.customer.name, cell: ({ row }) =>
      <Link className="table-link" to={"/customers/" + row.original.customer.id + "?tab=products"}>{row.original.customer.name}</Link> },
    { header: "Total Quantity Purchased", accessorFn: row => row.sales.quantity, cell: ({ row }) => quantityLabel(row.original.sales.quantity, product) },
    { header: "Total Purchase Value", accessorFn: row => row.sales.value, cell: ({ row }) => inr(row.original.sales.value) },
    { header: "Last Purchase Date", accessorFn: row => row.behaviour.last, cell: ({ row }) => date(row.original.behaviour.last) },
    { header: "Normal Purchase Cycle", accessorFn: row => row.behaviour.cycle,
      cell: ({ row }) => row.original.behaviour.cycle ? formatDays(row.original.behaviour.cycle) : "—" },
    { header: "Expected Next Purchase", accessorFn: row => row.behaviour.start, cell: ({ row }) => row.original.behaviour.start
      ? date(row.original.behaviour.start) + " – " + date(row.original.behaviour.end) : "—" },
    { header: "Purchase Activity Status", accessorFn: row => row.behaviour.status, cell: ({ row }) => <Status>{row.original.behaviour.status}</Status> },
  ]

  return <>
    <Link className="text-link back-link" to="/products?tab=products"><ArrowLeft size={16} /> Back to Product Analysis</Link>
    <PageHeader title={product.name} description={product.nature + " · Last sold " + date(last)}
      actions={category && <Link className="text-link" to={categoryUrl(category.id)}>{category.name}</Link>} />
    <div className="filter-panel"><PeriodFilter /></div>
    <DataFreshness scope="items" />
    <Panel title="Performance summary" description="Selected reporting period">
      <dl className="profile-metrics analytics-metrics">
        <div><dt>Total quantity sold</dt><dd>{quantityLabel(totals?.quantity ?? 0, product)}</dd></div>
        <div><dt>Product sales value</dt><dd>{inr(totals?.value ?? 0)}</dd></div>
        <div><dt>Customers purchased</dt><dd>{totals?.customers ?? 0}</dd></div>
        <div><dt>Purchase occasions</dt><dd>{totals?.occasions ?? 0}</dd></div>
      </dl>
    </Panel>
    <div className="analytics-grid">
      <Panel title="Monthly quantity sold" description={product.unit ? "Quantity in " + product.unit : "Recorded product quantity. Unit unknown."}>
        <MetricTrend data={monthly} series={[{ key: "quantity", name: product.unit ?? "Recorded quantity" }]} label="Monthly quantity sold" />
      </Panel>
      <Panel title="Monthly product sales value">
        <MetricTrend data={monthly} series={[{ key: "value", name: "Product sales value" }]} label="Monthly product sales value" money />
      </Panel>
    </div>
    <Panel title="Product purchasing frequency" description="Distinct customer purchase dates each month">
      <MetricTrend data={monthly} series={[{ key: "occasions", name: "Purchase occasions" }]} label="Monthly purchasing frequency" />
    </Panel>
    <Panel title="Customer purchasing history" description="Totals use the selected period. Purchase timing uses each customer’s verified history.">
      <DataTable data={customers} columns={columns} caption="Customer purchasing history" />
    </Panel>
  </>
}
