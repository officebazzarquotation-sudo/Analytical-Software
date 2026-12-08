import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Select, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PURCHASING_NATURES } from "@/domain/products/types"
import type { Product, PurchasingNature } from "@/domain/products/types"
import { Link } from "react-router-dom"
import { productUrl } from "./product-links"

export function ProductMaster({ products }: { products: Product[] }) {
  const { state, repository, commit } = useDemo()
  const [editing, setEditing] = useState<Product>()
  const [feedback, setFeedback] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const categoryName = (id: string) => state.categories.find(category => category.id === id)?.name ?? "—"

  const columns: ColumnDef<Product>[] = [
    { header: "Product ID", accessorKey: "id" },
    { header: "Product Name", accessorKey: "name", cell: ({ row }) =>
      <Link className="table-link" to={productUrl(row.original.id)}>{row.original.name}</Link> },
    { header: "Normalized Name", accessorKey: "normalizedName" },
    { header: "Category", accessorFn: product => categoryName(product.categoryId) },
    { header: "Purchasing Nature", accessorKey: "nature" },
    { header: "Unit", accessorKey: "unit", cell: ({ row }) => row.original.unit ?? "Unknown" },
    { header: "Status", accessorKey: "active", cell: ({ row }) => <Status>{row.original.active ? "Active" : "Inactive"}</Status> },
    { header: "Action", id: "edit", cell: ({ row }) => <Button size="sm" variant="outline"
      onClick={() => { setEditing(row.original); setFeedback(""); setError("") }}>Edit<span className="sr-only"> {row.original.name}</span></Button> },
  ]

  async function save(product: Product) {
    setBusy(true)
    setError("")
    try {
      commit(await repository.saveProduct(product.id, product.categoryId, product.nature))
      setFeedback(product.name + " updated.")
      setEditing(undefined)
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  return <>
    {feedback && <p className="feedback success" role="status">{feedback}</p>}
    <div className="table-tools"><span>Catalogue filters use category and product name.</span></div>
    <DataTable data={products} columns={columns} caption="Product master" />
    <Dialog open={Boolean(editing)} onOpenChange={open => { if (!open && !busy) setEditing(undefined) }}>
      {editing && <DialogContent>
        <DialogHeader><DialogTitle>Edit {editing.name}</DialogTitle>
          <DialogDescription>Set the product category and how customers typically purchase this item.</DialogDescription></DialogHeader>
        <form className="form-grid" onSubmit={event => { event.preventDefault(); void save(editing) }}>
          <Field label="Category"><Select value={editing.categoryId} onChange={event => setEditing({ ...editing, categoryId: event.target.value })}>
            {state.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </Select></Field>
          <Field label="Purchasing nature"><Select value={editing.nature} onChange={event => setEditing({ ...editing, nature: event.target.value as PurchasingNature })}>
            {PURCHASING_NATURES.map(nature => <option key={nature}>{nature}</option>)}
          </Select></Field>
          {error && <p className="feedback error" role="alert">{error}</p>}
          <div className="inline-actions">
            <Button variant="outline" type="button" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</Button>
            <Button type="submit" disabled={busy}>Save product</Button>
          </div>
        </form>
      </DialogContent>}
    </Dialog>
  </>
}
