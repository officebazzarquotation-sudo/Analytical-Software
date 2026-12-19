import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Field, Panel, SearchField, Select, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { DataTable } from "@/components/tables/data-table"
import { calculateAmounts, inr } from "@/domain/financial/invoices"
import { REPORT_TYPES } from "@/domain/products/types"
import type { ImportPreview } from "@/services/imports"
import { importStatuses, type Validation } from "@/services/import-validation"

interface DisplayRow extends Validation {
  index: number
  fields: (string | number)[]
  references?: { label: string; value: string }[]
  replaceable?: boolean
}

export function ImportPreviewPanel({ preview, fileName, replacements, setReplacements, busy, error, onConfirm, onCancel }: {
  preview: ImportPreview; fileName: string; replacements: number[]; setReplacements: (value: number[]) => void;
  busy: boolean; error: string; onConfirm: () => void; onCancel: () => void
}) {
  const { date, state } = useDemo()
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const mobile = preview.reportType === "mobiles"
  const dateLabel = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? date(value) : value || "—"
  let headers: string[]
  let data: DisplayRow[]
  if (preview.reportType === "invoice") {
    headers = ["Bill Date", "Bill Number", "PO Number", "Customer Name", "Gross Amount", "GST Amount", "Net Amount"]
    data = preview.rows.map(({ invoice: { source }, index, status, message }) => {
      const amounts = calculateAmounts(source)
      return { index, status, message, fields: [dateLabel(source.billDate), source.billNo || "—", source.poNo || "—", source.partyName || "—",
        ...[amounts.gross, amounts.gst, amounts.net].map(value => Number.isSafeInteger(value) ? inr(value) : "—")] }
    })
  } else if (preview.reportType === "items") {
    headers = ["Customer Name", "Bill Date", "Bill Number", "Product Name", "Quantity", "Rate", "Product Amount"]
    data = preview.rows.map(({ index, item, product, customer, invoice, status, message }) => ({
      index, status, message, fields: [customer?.name ?? "—", date(invoice?.source.billDate ?? null), item.invoiceBillNo || "—",
        product?.name ?? item.productId, item.quantity, inr(item.ratePaise), inr(item.amountPaise)],
      references: [
        { label: "Bill No (A)", value: item.source.billNoA }, { label: "Bill No (C)", value: item.source.billNoC },
        { label: "R/I", value: item.source.ri || "—" }, { label: "Source row", value: String(item.source.row) },
      ],
    }))
  } else {
    headers = ["Source Party Name", "Matched Customer Name", "Existing Mobile Number", "Proposed Mobile Number"]
    data = preview.rows.map(row => ({
      index: row.index, status: row.status, message: row.message, replaceable: row.issue === "existing",
      fields: [row.source.partyName, row.customer?.name ?? "—", row.customer?.mobileNumbers?.join(", ") || "—",
        row.proposed.join(", ") || row.source.mobile || "—"],
    }))
  }
  const term = search.trim().toLowerCase()
  const rows = data.filter(row => (!status || status === row.status) &&
    (!term || [...row.fields, row.message, ...(row.references?.map(field => field.value) ?? [])].some(value => String(value).toLowerCase().includes(term))))
  const columns: ColumnDef<DisplayRow>[] = [
    ...headers.map((header, field): ColumnDef<DisplayRow> => ({
      header, accessorFn: row => row.fields[field], enableSorting: false,
    })),
    { header: "Validation", accessorKey: "status", cell: ({ row }) => <Status>{row.original.status}</Status> },
    { header: "Details", id: "details", cell: ({ row }) => <>
      <ValidationDetails row={row.original} />
      {row.original.replaceable && <label className="import-replace">
        <input type="checkbox" checked={replacements.includes(row.original.index)} disabled={busy}
          onChange={event => setReplacements(event.target.checked ? [...replacements, row.original.index] :
            replacements.filter(index => index !== row.original.index))} />
        Replace existing numbers <span className="sr-only">for {row.original.fields[1]}</span>
      </label>}
    </> },
  ]
  const counts = [
    ["Ready", preview.added], ["Duplicate", preview.duplicates], ["Unmatched", preview.unmatched],
    ["Requires review", preview.review], ["Rejected", preview.rejected],
  ] as const
  const accepted = preview.added + replacements.length
  const coverage = preview.reportType === "mobiles" ? null : state.coverage[preview.reportType]
  return <Panel title="Import preview" description={"Fictional validation results for " + REPORT_TYPES[preview.reportType] + "."}>
    <div className="import-summary"><span><strong>{preview.total}</strong> total records</span>
      {counts.map(([label, number]) => <span key={label}><Status>{label}</Status><strong>{number}</strong></span>)}
    </div>
    {mobile && <p className="import-note">{preview.matched} uniquely matched customers (including excluded records) ·{" "}
      Missing numbers {preview.rows.filter(row => row.issue === "missing").length} ·{" "}
      Invalid numbers {preview.rows.filter(row => row.issue === "invalid").length} ·{" "}
      Ambiguous matches {preview.rows.filter(row => row.issue === "ambiguous").length} ·{" "}
      Existing number conflicts {preview.rows.filter(row => row.issue === "existing").length}</p>}
    <div className="table-tools import-tools">
      <Field label="Preview search"><SearchField label="Search preview records" value={search} onChange={setSearch} /></Field>
      <Field label="Validation status"><Select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">All validation states</option>{importStatuses.map(item => <option key={item}>{item}</option>)}
      </Select></Field>
      <span aria-live="polite" className="import-note">{rows.length} matching records</span>
    </div>
    <DataTable data={rows} columns={columns} caption="Import preview" pageSize={12} tableClassName="import-preview-table"
      emptyDetail="No preview rows match these filters." />
    <section className="import-confirm">
      <div>
        <h3>Confirm {REPORT_TYPES[preview.reportType]}</h3>
        <p>{fileName} · {accepted} accepted · {preview.total - accepted} excluded</p>
        {preview.reportType === "invoice" && <p>Accepted invoice totals · Gross {inr(preview.totals.gross)} · GST {inr(preview.totals.gst)} · Net {inr(preview.totals.net)}</p>}
        {preview.reportType === "items" && <p>Accepted Product Sales Value {inr(preview.productValue)}</p>}
        {mobile ? <p>{preview.added} blank contact {preview.added === 1 ? "list" : "lists"} to fill ·{" "}
          {replacements.length} existing {replacements.length === 1 ? "list" : "lists"} to replace</p>
          : <p>Latest accepted transaction {date(preview.latestTransaction ?? null)} · Confirmed coverage remains {date(coverage)}</p>}
        <small>Filters change only the preview display. Confirmation saves all accepted records.</small>
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <div className="inline-actions">
        <Button variant="outline" disabled={busy} onClick={onCancel}>Cancel Import</Button>
        <Button disabled={busy || !accepted} onClick={onConfirm}>{busy ? "Importing…" : "Confirm Import"}</Button>
      </div>
    </section>
  </Panel>
}

function ValidationDetails({ row }: { row: DisplayRow }) {
  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="sm">View details<span className="sr-only"> for row {row.index + 1}</span></Button></DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>Validation details · Row {row.index + 1}</DialogTitle>
        <DialogDescription>{row.status}</DialogDescription></DialogHeader>
      <p>{row.message}</p>
      {row.references && <dl className="invoice-fields">{row.references.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    </DialogContent>
  </Dialog>
}
