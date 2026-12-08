import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { calculateAmounts, inr, invoiceColumns, invoiceSourceValues } from "@/domain/financial/invoices"
import type { AmountType, Invoice } from "@/domain/types"
import { DataTable } from "./data-table"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function InvoiceTable({ invoices, showCustomer = true, amount = "net" }: { invoices: Invoice[]; showCustomer?: boolean; amount?: AmountType }) {
  const { date } = useDemo()
  const [selected, setSelected] = useState<Invoice>()
  const columns: ColumnDef<Invoice>[] = [
    { header: "Bill No", accessorFn: row => row.source.billNo, cell: ({ row }) =>
      <button type="button" className="table-link" onClick={() => setSelected(row.original)}>{row.original.source.billNo}</button> },
    { header: "Bill Date", accessorFn: row => row.source.billDate, cell: ({ row }) => date(row.original.source.billDate) },
    ...(showCustomer ? [{ header: "Customer", accessorFn: (row: Invoice) => row.source.partyName }] : []),
    { header: "City", accessorFn: row => row.source.cityName },
    { header: "Gross Amount", accessorFn: row => calculateAmounts(row.source).gross, cell: ({ getValue }) => <span className={amount === "gross" ? "strong-number" : ""}>{inr(Number(getValue()))}</span> },
    { header: "GST Amount", accessorFn: row => calculateAmounts(row.source).gst, cell: ({ getValue }) => <span className={amount === "gst" ? "strong-number" : ""}>{inr(Number(getValue()))}</span> },
    { header: "Net Amount", accessorFn: row => calculateAmounts(row.source).net, cell: ({ getValue }) => <span className={amount === "net" ? "strong-number" : ""}>{inr(Number(getValue()))}</span> },
  ]

  return <>
    <DataTable caption="Invoice register" data={invoices} columns={columns} />
    <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) setSelected(undefined) }}>
      {selected && <DialogContent className="detail-dialog">
        <DialogHeader><DialogTitle>Invoice {selected.source.billNo}</DialogTitle><DialogDescription>Source fields from the fictional invoice record.</DialogDescription></DialogHeader>
        <dl className="invoice-fields">
          {invoiceSourceValues(selected.source).map((value, index) => <div key={invoiceColumns[index]}>
            <dt>{invoiceColumns[index]}</dt>
            <dd>{typeof value === "number" ? inr(Math.round(value * 100)) :
              (index === 1 || index === 2) ? date(value) : value || "—"}</dd>
          </div>)}
        </dl>
      </DialogContent>}
    </Dialog>
  </>
}
