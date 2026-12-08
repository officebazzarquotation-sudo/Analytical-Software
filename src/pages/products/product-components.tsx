import type { ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router-dom"
import { ArrowRight } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { formatDays } from "@/domain/dates"
import { inr } from "@/domain/financial/invoices"
import type { Customer } from "@/domain/types"
import type { Product } from "@/domain/products/types"
import type { PurchaseActivity } from "@/domain/products/activity"
import type { productSummaries } from "@/services/product-analytics"
import { categoryUrl, productUrl } from "./product-links"

type ProductSummary = ReturnType<typeof productSummaries>[number]
export type ActivityRow = PurchaseActivity & { id: string; name: string; scope: "Category" | "Product" | "Customer"; customer: Customer }

export const quantityLabel = (quantity: number, product: Product) =>
  quantity.toLocaleString("en-IN", { maximumFractionDigits: 12 }) + (product.unit ? " " + product.unit : "")

export function Growth({ value }: { value: number | null }) {
  return value === null ? <>—</> : <span className={value < 0 ? "negative" : value > 0 ? "positive" : ""}>
    {value > 0 ? "+" : ""}{(value * 100).toFixed(1)}%
  </span>
}

export function ProductSalesTable({ rows, customer = false }: { rows: ProductSummary[]; customer?: boolean }) {
  const { date } = useDemo()
  const columns: ColumnDef<ProductSummary>[] = [
    { header: "Product Name", accessorFn: row => row.product.name, cell: ({ row }) =>
      <Link className="table-link" to={productUrl(row.original.product.id)}>{row.original.product.name}</Link> },
    { header: "Category", accessorFn: row => row.category.name, cell: ({ row }) =>
      <Link className="table-link" to={categoryUrl(row.original.category.id)}>{row.original.category.name}</Link> },
    ...(!customer ? [{ header: "Purchasing Nature", accessorFn: (row: ProductSummary) => row.product.nature }] : []),
    { header: customer ? "Total Quantity Purchased" : "Quantity Sold", accessorKey: "quantity",
      cell: ({ row }) => quantityLabel(row.original.quantity, row.original.product) },
    { header: customer ? "Total Purchase Value" : "Product Sales Value", accessorKey: "value", cell: ({ row }) => inr(row.original.value) },
    ...(!customer ? [{ header: "Customers", accessorKey: "customers" }, { header: "Purchase Occasions", accessorKey: "occasions" }] : []),
    { header: customer ? "Last Purchase Date" : "Last Sold Date", accessorKey: "last", cell: ({ row }) => date(row.original.last) },
    ...(!customer ? [
      { header: "Sales Trend", accessorKey: "growth", cell: ({ row }: { row: { original: ProductSummary } }) => <Growth value={row.original.growth} /> },
      { header: "View Details", id: "action", cell: ({ row }: { row: { original: ProductSummary } }) =>
        <Link className="row-action" to={productUrl(row.original.product.id)} aria-label={"View " + row.original.product.name}><ArrowRight size={16} /></Link> },
    ] : []),
  ]
  return <DataTable data={rows} columns={columns} caption={customer ? "Products purchased" : "Product sales"} />
}

export function ActivityTable({ rows, showCustomer = true }: { rows: ActivityRow[]; showCustomer?: boolean }) {
  const { date } = useDemo()
  const columns: ColumnDef<ActivityRow>[] = [
    ...(showCustomer ? [{ header: "Customer Name", accessorFn: (row: ActivityRow) => row.customer.name, cell: ({ row }: { row: { original: ActivityRow } }) =>
      <Link className="table-link" to={"/customers/" + row.original.customer.id + "?tab=activity"}>{row.original.customer.name}</Link> }] : []),
    { header: "Product or Category", accessorKey: "name", cell: ({ row: { original: item } }) => <>
      {item.scope === "Customer" ? item.name :
        <Link className="table-link" to={item.scope === "Product" ? productUrl(item.id) : categoryUrl(item.id)}>{item.name}</Link>}
      <small className="cell-note">{item.scope}</small>
    </> },
    { header: "Purchasing Pattern", accessorKey: "pattern" },
    { header: "Last Purchase Date", accessorKey: "last", cell: ({ row }) => date(row.original.last) },
    { header: "Typical Cycle", accessorKey: "cycle", cell: ({ row }) => row.original.cycle ? formatDays(row.original.cycle) : "—" },
    { header: "Days Since Purchase", accessorKey: "since", cell: ({ row }) => row.original.since ?? "—" },
    { header: "Expected Purchase Window", accessorKey: "start", cell: ({ row }) => row.original.start
      ? date(row.original.start) + " – " + date(row.original.end) : "—" },
    { header: "Purchase Activity Status", accessorKey: "status", cell: ({ row }) => <Status>{row.original.status}</Status> },
    { header: "Follow-up Recommendation", accessorKey: "recommendation", cell: ({ row }) =>
      <span className="analytics-wrap">{row.original.recommendation}</span> },
  ]
  return <DataTable data={rows} columns={columns} caption="Purchase activity" emptyDetail="No purchase activity matches these filters." />
}
