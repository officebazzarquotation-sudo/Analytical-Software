import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Select, Status } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { inr } from "@/domain/financial/invoices"
import { formatPaiseInput, parseRupeesToPaise } from "@/domain/products/rates"
import { PURCHASING_NATURES, unclassifiedCategory } from "@/domain/products/types"
import type { Product, PurchasingNature } from "@/domain/products/types"
import { Link } from "react-router-dom"
import { productUrl } from "./product-links"

export function isUnclassified(product: Product, categories: { id: string }[]) {
  return product.nature === "Unclassified" || product.categoryId === unclassifiedCategory.id ||
    !categories.some(category => category.id === product.categoryId)
}

export function ProductMaster({ products }: { products: Product[] }) {
  const { state, repository, commit } = useDemo()
  const [editing, setEditing] = useState<Product>()
  const [standardRate, setStandardRate] = useState("")
  const [mrpRate, setMrpRate] = useState("")
  const [feedback, setFeedback] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const categoryName = (id: string) => state.categories.find(category => category.id === id)?.name ?? unclassifiedCategory.name

  function openEditor(product: Product) {
    setEditing(product)
    setStandardRate(formatPaiseInput(product.standardRatePaise))
    setMrpRate(formatPaiseInput(product.mrpPaise))
    setFeedback("")
    setError("")
  }

  const columns: ColumnDef<Product>[] = [
    { header: "Product Name", accessorKey: "name", cell: ({ row }) =>
      <Link className="table-link" to={productUrl(row.original.id)}>{row.original.name}</Link> },
    { header: "Category", accessorFn: product => categoryName(product.categoryId) },
    { header: "Purchasing Nature", accessorKey: "nature" },
    { header: "Unit", accessorKey: "unit", cell: ({ row }) => row.original.unit ?? "Unknown" },
    { header: "Standard Rate", accessorFn: product => product.standardRatePaise ?? -1,
      cell: ({ row }) => row.original.standardRatePaise != null ? inr(row.original.standardRatePaise) : "—" },
    { header: "MRP", accessorFn: product => product.mrpPaise ?? -1,
      cell: ({ row }) => row.original.mrpPaise != null ? inr(row.original.mrpPaise) : "—" },
    { header: "Classification Status", accessorFn: product => isUnclassified(product, state.categories) ? "Needs classification" : "Classified",
      cell: ({ getValue }) => <Status>{String(getValue())}</Status> },
    { header: "Action", id: "edit", cell: ({ row }) => <Button size="sm" variant="outline"
      onClick={() => openEditor(row.original)}>Edit<span className="sr-only"> {row.original.name}</span></Button> },
  ]

  async function save(product: Product) {
    setBusy(true)
    setError("")
    try {
      const standardRatePaise = parseRupeesToPaise(standardRate, "Standard rate")
      const mrpPaise = parseRupeesToPaise(mrpRate, "MRP")
      const category = state.categories.some(category => category.id === product.categoryId) ? product.categoryId : unclassifiedCategory.id
      commit(await repository.saveProduct(product.id, category, product.nature, { standardRatePaise, mrpPaise }))
      setFeedback(product.name + " updated.")
      setEditing(undefined)
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  return <>
    {feedback && <p className="feedback success" role="status">{feedback}</p>}
    <DataTable data={products} columns={columns} caption="Product master" />
    <Dialog open={Boolean(editing)} onOpenChange={open => { if (!open && !busy) setEditing(undefined) }}>
      {editing && <DialogContent>
        <DialogHeader><DialogTitle>Edit {editing.name}</DialogTitle>
          <DialogDescription>Set the product category, purchasing nature, standard selling rate and MRP.</DialogDescription></DialogHeader>
        <form className="form-grid" onSubmit={event => { event.preventDefault(); void save(editing) }}>
          <Field label="Product name"><input className="control" value={editing.name} readOnly /></Field>
          {editing.unit && <Field label="Verified unit"><input className="control" value={editing.unit} readOnly /></Field>}
          <Field label="Category"><Select value={state.categories.some(category => category.id === editing.categoryId) ? editing.categoryId : unclassifiedCategory.id} onChange={event => setEditing({ ...editing, categoryId: event.target.value })}>
            {!state.categories.some(category => category.id === unclassifiedCategory.id) && <option value={unclassifiedCategory.id}>Unclassified</option>}
            {state.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </Select></Field>
          <Field label="Purchasing nature"><Select value={editing.nature} onChange={event => setEditing({ ...editing, nature: event.target.value as PurchasingNature })}>
            {PURCHASING_NATURES.map(nature => <option key={nature}>{nature}</option>)}
          </Select></Field>
          <Field label="Standard rate (₹)"><input className="control" inputMode="decimal" placeholder="Leave blank if not set"
            value={standardRate} onChange={event => setStandardRate(event.target.value)} /></Field>
          <Field label="MRP (₹)"><input className="control" inputMode="decimal" placeholder="Leave blank if not set"
            value={mrpRate} onChange={event => setMrpRate(event.target.value)} /></Field>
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
