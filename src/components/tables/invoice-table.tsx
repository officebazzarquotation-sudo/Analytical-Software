import { useMemo, useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { amountLabels, calculateAmounts, inr, invoiceColumns, invoiceSourceValues, summarizeInvoices } from "@/domain/financial/invoices"
import type { AmountType, Invoice } from "@/domain/types"
import { DataTable } from "./data-table"
import { Link } from "react-router-dom"
import { productTransactions } from "@/services/product-analytics"
import { productUrl } from "@/pages/products/product-links"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function InvoiceTable({ invoices, showCustomer = true, amount = "net", register = false }: { invoices: Invoice[]; showCustomer?: boolean; amount?: AmountType; register?: boolean }) {
  const { date } = useDemo()
  const [selected, setSelected] = useState<Invoice>()
  const bill: ColumnDef<Invoice> = { header: "Bill No", accessorFn: row => row.source.billNo, cell: ({ row }) =>
      <button type="button" className="table-link" onClick={() => setSelected(row.original)}>{row.original.source.billNo}</button> }
  const billDate: ColumnDef<Invoice> = { header: "Bill Date", accessorFn: row => row.source.billDate, cell: ({ row }) => date(row.original.source.billDate) }
  const columns: ColumnDef<Invoice>[] = [
    ...(register ? [billDate, bill, { header: "PO Number", accessorFn: (row: Invoice) => row.source.poNo }] : [bill, billDate]),
    ...(showCustomer ? [{ header: register ? "Customer Name" : "Customer", accessorFn: (row: Invoice) => row.source.partyName }] : []),
    ...(!register ? [{ header: "City", accessorFn: (row: Invoice) => row.source.cityName }] : []),
    { header: "Gross Amount", accessorFn: row => calculateAmounts(row.source).gross, cell: ({ getValue }) => <span className={amount === "gross" ? "strong-number" : ""}>{inr(Number(getValue()))}</span> },
    { header: "GST Amount", accessorFn: row => calculateAmounts(row.source).gst, cell: ({ getValue }) => <span className={amount === "gst" ? "strong-number" : ""}>{inr(Number(getValue()))}</span> },
    { header: "Net Amount", accessorFn: row => calculateAmounts(row.source).net, cell: ({ getValue }) => <span className={amount === "net" ? "strong-number" : ""}>{inr(Number(getValue()))}</span> },
  ]

  const sortedInvoices = useMemo(
    () => [...invoices].sort((a, b) =>
      b.source.billDate.localeCompare(a.source.billDate) ||
      b.source.billNo.localeCompare(a.source.billNo),
    ),
    [invoices],
  )
  const totals = register ? summarizeInvoices(sortedInvoices) : null
  return <>
    <DataTable caption="Invoice register" data={sortedInvoices} columns={columns} tableClassName={register ? "sales-numeric invoice-register-table" : undefined}
      footer={totals && <tr><th colSpan={columns.length - 3} scope="row">Total · {totals.invoiceCount} invoices</th>
        {(["gross", "gst", "net"] as const).map(key => <td key={key}>{inr(totals[key])}</td>)}</tr>} />
    <InvoiceDetails invoice={selected} onClose={() => setSelected(undefined)} showItems={register} />
  </>
}

export function InvoiceDetails({ invoice: selected, onClose, showItems: register = false }: {
  invoice?: Invoice; onClose: () => void; showItems?: boolean
}) {
  const { date, state } = useDemo()
  const lines = selected && register ? productTransactions(state).filter(row => row.item.invoiceBillNo === selected.source.billNo) : []
  return <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) onClose() }}>
      {selected && <DialogContent className="detail-dialog">
        <DialogHeader><DialogTitle>Invoice {selected.source.billNo}</DialogTitle><DialogDescription>{state.mode === "live" ? "Source fields from the imported invoice report." : "Source fields from the fictional invoice record."}</DialogDescription></DialogHeader>
        <dl className="invoice-fields">
          {invoiceSourceValues(selected.source).map((value, index) => <div key={invoiceColumns[index]}>
            <dt>{invoiceColumns[index]}</dt>
            <dd>{typeof value === "number" ? inr(Math.round(value * 100)) :
              (index === 1 || index === 2) ? date(value) : value || "—"}</dd>
          </div>)}
          {selected.source.rawPoDate && <div><dt>PO date as supplied</dt><dd>{selected.source.rawPoDate}</dd></div>}
          {register && (["gross", "gst", "net"] as const).map(key => <div key={key}>
            <dt>Calculated {amountLabels[key]} Amount</dt><dd>{inr(calculateAmounts(selected.source)[key])}</dd>
          </div>)}
        </dl>
        {register && <section className="invoice-items" aria-label="Verified invoice items">
          <h3>Verified Invoice Items</h3>
          {lines.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="Invoice item table">
            <table className="data-table sales-numeric">
              <thead><tr><th scope="col">Product Name</th><th scope="col">Quantity</th><th scope="col">Rate</th><th scope="col">Product Amount</th></tr></thead>
              <tbody>{lines.map(({ item, product }) => <tr key={item.id}>
                <td><Link className="table-link" to={productUrl(product.id)} onClick={() => onClose()}>{product.name}</Link></td>
                <td>{item.quantity.toLocaleString("en-IN", { maximumFractionDigits: 20 })} {product.unit}</td>
                <td>{inr(item.ratePaise)}</td><td>{inr(item.amountPaise)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="sales-note">Verified item details are unavailable for this invoice.</p>}
        </section>}
      </DialogContent>}
    </Dialog>
}
