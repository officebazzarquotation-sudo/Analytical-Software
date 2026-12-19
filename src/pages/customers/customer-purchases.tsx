import { useState } from "react"
import { Download, RotateCcw } from "lucide-react"
import { Link } from "react-router-dom"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Field, Panel, SearchField, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { DataTable } from "@/components/tables/data-table"
import { inr } from "@/domain/financial/invoices"
import { PURCHASING_NATURES, unclassifiedCategory } from "@/domain/products/types"
import { categorySummaries, productFilters, productSummaries, type ProductTransaction } from "@/services/product-analytics"
import { ProductSalesTable } from "@/pages/products/product-components"
import { categoryUrl } from "@/pages/products/product-links"
import { downloadCsv } from "@/utils/csv"

type CategorySummary = ReturnType<typeof categorySummaries>[number]

export function CustomerPurchases({ transactions, customer }: { transactions: ProductTransaction[]; customer: string }) {
  const { date, state } = useDemo()
  const [name, setName] = useState("")
  const [category, setCategory] = useState("")
  const [nature, setNature] = useState("")
  const rows = productFilters(transactions, category, name, "").filter(entry => !nature || entry.product.nature === nature)
  const products = productSummaries(rows)
  const categories = categorySummaries(rows)
  const groups = [...state.categories, ...(!state.categories.some(item => item.id === unclassifiedCategory.id) ? [unclassifiedCategory] : [])]
  const categoryLink = (id: string) => categoryUrl(id) + "&customer=" + encodeURIComponent(customer)
  const columns: ColumnDef<CategorySummary>[] = [
    { header: "Product Category", accessorFn: row => row.category.name, cell: ({ row }) =>
      <Link className="table-link" to={categoryLink(row.original.category.id)}>{row.original.category.name}</Link> },
    { header: "Distinct Products Purchased", accessorKey: "products" },
    { header: "Product Sales Value", accessorKey: "value", cell: ({ row }) => inr(row.original.value) },
    { header: "Purchase Occasions", accessorKey: "occasions" },
    { header: "Last Category Purchase Date", accessorKey: "last", cell: ({ row }) => date(row.original.last) },
  ]

  function exportProducts() {
    downloadCsv("ob-customer-products.csv", [
      ["Product Name", "Category", "Purchasing Nature", "Quantity Purchased", "Unit", "Product Sales Value (INR)", "Purchase Occasions", "Last Purchase Date"],
      ...products.map(row => [row.product.name, row.category.name, row.product.nature, row.quantity ?? "", row.product.unit ?? "",
        row.value / 100, row.occasions, row.last ? date(row.last) : ""]),
    ])
  }

  function exportCategories() {
    downloadCsv("ob-customer-categories.csv", [
      ["Product Category", "Distinct Products Purchased", "Product Sales Value (INR)", "Purchase Occasions", "Last Category Purchase Date"],
      ...categories.map(row => [row.category.name, row.products, row.value / 100, row.occasions, row.last ? date(row.last) : ""]),
    ])
  }

  return <>
    <Panel title="Products purchased" description="Product Sales Value uses verified item amounts for the selected period."
      action={<Button variant="outline" disabled={!products.length} onClick={exportProducts}><Download /> Export products CSV</Button>}>
      <div className="table-tools customer-tools">
        <Field label="Product"><SearchField label="Search products" value={name} onChange={setName} /></Field>
        <Field label="Product category"><Select value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">All categories</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </Select></Field>
        <Field label="Purchasing nature"><Select value={nature} onChange={event => setNature(event.target.value)}>
          <option value="">All purchasing natures</option>{PURCHASING_NATURES.map(item => <option key={item}>{item}</option>)}
        </Select></Field>
        {(name || category || nature) && <Button className="filter-reset" variant="ghost" onClick={() => { setName(""); setCategory(""); setNature("") }}>
          <RotateCcw /> Clear product filters
        </Button>}
      </div>
      <ProductSalesTable rows={products} customer customerFilter={customer} categoryLink={categoryLink} />
    </Panel>
    <Panel title="Category coverage" description="Verified category purchases for the selected period and product filters."
      action={<Button variant="outline" disabled={!categories.length} onClick={exportCategories}><Download /> Export categories CSV</Button>}>
      <DataTable columns={columns} data={categories} caption="Customer category purchases" tableClassName="customer-category-table" />
    </Panel>
  </>
}
