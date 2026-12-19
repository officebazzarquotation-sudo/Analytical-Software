import type { ReactNode } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { DataTable } from "@/components/tables/data-table"
import { inr } from "@/domain/financial/invoices"
import type { Product } from "@/domain/products/types"
import type { SalesComparison } from "@/services/sales-analysis"
import type { productSummaries } from "@/services/product-analytics"
import { categoryUrl, productUrl } from "./product-links"

type ProductSummary = ReturnType<typeof productSummaries>[number]

export const quantityLabel = (quantity: number | null, product?: Product) =>
  quantity === null ? "—" : quantity.toLocaleString("en-IN", { maximumFractionDigits: 12 }) + (product?.unit ? " " + product.unit : "")

export function Growth({ value }: { value: number | null }) {
  return value === null ? <>—</> : <span className={value < 0 ? "negative" : value > 0 ? "positive" : ""}>
    {value > 0 ? "+" : ""}{(value * 100).toFixed(1)}%
  </span>
}

export function comparisonColumns<T extends { comparison?: SalesComparison }>(): ColumnDef<T>[] {
  return [
    { header: "Previous Value", accessorFn: row => row.comparison?.previous, cell: ({ row }) => amountLabel(row.original.comparison?.previous) },
    { header: "Difference", accessorFn: row => row.comparison?.difference, cell: ({ row }) => amountLabel(row.original.comparison?.difference) },
    { header: "Sales Trend", accessorFn: row => row.comparison?.percentage,
      cell: ({ row }) => {
        const result = row.original.comparison
        return result?.percentage != null ? <Growth value={result.percentage / 100} />
          : <span title={result?.note}>{result?.note === "New sales" ? result.note : "N/A"}</span>
      } },
  ]
}

export const amountLabel = (value?: number | null) => value == null ? "N/A" : inr(value)

export function ProductSalesTable({ rows, customer = false, compare = false, footer, customerFilter = "", categoryLink = categoryUrl }: {
  rows: (ProductSummary & { comparison?: SalesComparison })[]; customer?: boolean; compare?: boolean;
  footer?: ReactNode; customerFilter?: string; categoryLink?: (id: string) => string
}) {
  const { date } = useDemo()
  const columns: ColumnDef<ProductSummary & { comparison?: SalesComparison }>[] = [
    { header: "Product Name", accessorFn: row => row.product.name, cell: ({ row }) =>
      <Link className="table-link" to={productUrl(row.original.product.id, customerFilter)}>{row.original.product.name}</Link> },
    { header: "Category", accessorFn: row => row.category.name, cell: ({ row }) =>
      <Link className="table-link" to={categoryLink(row.original.category.id)}>{row.original.category.name}</Link> },
    { header: "Purchasing Nature", accessorFn: row => row.product.nature },
    { header: customer ? "Total Quantity Purchased" : "Quantity Sold", accessorKey: "quantity",
      cell: ({ row }) => quantityLabel(row.original.quantity, row.original.product) },
    { header: "Product Sales Value", accessorKey: "value", cell: ({ row }) => amountLabel(compare ? row.original.comparison?.current : row.original.value) },
    ...(!customer ? [{ header: "Customers Purchased", accessorKey: "customers" }] : []),
    { header: "Purchase Occasions", accessorKey: "occasions" },
    { header: customer ? "Last Purchase Date" : "Last Sold Date", accessorKey: "last", cell: ({ row }) => date(row.original.last) },
    ...(compare ? comparisonColumns<ProductSummary & { comparison?: SalesComparison }>() : []),
  ]
  return <DataTable data={rows} columns={columns} caption={customer ? "Products purchased" : "Product sales"} footer={footer}
    tableClassName={customer ? "customer-products-table" : "product-sales-table product-sticky"} emptyDetail="No recorded product sales match these filters." />
}
