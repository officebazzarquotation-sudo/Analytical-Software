import { useRef, useState } from "react"
import type { ReactNode } from "react"
import { useSearchParams } from "react-router-dom"
import { Check, Clock3, Download, FileSpreadsheet, Info, UploadCloud, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Empty, PageHeader, Panel, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DataFreshness } from "@/components/data-freshness"
import { importFixture } from "@/data/demo/seed"
import { kolkataDate, TIME_ZONE } from "@/domain/dates"
import { calculateAmounts, inr, invoiceColumns, invoiceSourceValues } from "@/domain/financial/invoices"
import type { DemoRepository } from "@/repositories/demo-repository"
import { downloadCsv } from "@/utils/csv"
import { REPORT_TYPES } from "@/domain/products/types"
import type { ReportType } from "@/domain/products/types"
import { previewItemImport } from "@/services/imports"

type Preview = Awaited<ReturnType<DemoRepository["previewImport"]>>
const importTime = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: TIME_ZONE })

export function ImportData() {
  const [params, setParams] = useSearchParams()
  const report = params.get("report") === "items" ? "items" : "invoice"
  return <ReportImport key={report} report={report} selector={
    <Tabs value={report} onValueChange={value => setParams(value === "items" ? { report: value } : {}, { replace: true })}>
      <div className="tabs-heading panel analytics-tabs"><TabsList variant="line" aria-label="Miracle report type">
        <TabsTrigger value="invoice">{REPORT_TYPES.invoice}</TabsTrigger>
        <TabsTrigger value="items">{REPORT_TYPES.items}</TabsTrigger>
      </TabsList></div>
    </Tabs>
  } />
}

function ReportImport({ report, selector }: { report: ReportType; selector: ReactNode }) {
  const { state, date, repository, commit, today } = useDemo()
  const isItems = report === "items"
  const history = state.imports.filter(item => item.reportType === report)
  const units = isItems ? "item lines" : "invoices"
  const [filename, setFilename] = useState("")
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState("")
  const input = useRef<HTMLInputElement>(null)

  function chooseFile(file?: File) {
    if (!file) return
    setPreview(undefined)
    setResult("")
    if (!/\.xlsx?$/i.test(file.name)) {
      setError("Choose an XLS or XLSX workbook.")
      setFilename("")
      return
    }
    setError("")
    setFilename(file.name)
  }

  async function simulate() {
    setBusy(true); setError(""); setResult(""); setPreview(undefined)
    try { setPreview(await repository.previewImport(report)) }
    catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  async function confirm() {
    setBusy(true); setError("")
    try {
      const next = await repository.confirmImport(report)
      commit(next)
      setResult(next.imports[0].added + " fictional " + units + " added. " +
        (isItems ? "Product and category analysis has been updated." : "Sales and purchase activity have been updated."))
      setPreview(undefined); setFilename("")
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  function downloadTemplate() {
    if (isItems) {
      const invoices = importFixture(today)
      const selected = previewItemImport(state, today).rows.slice(0, 9)
      downloadCsv("miracle-fictional-item-detail-template.csv", [
        ["Bill No (A)", "Bill Date", "Bill No (C)", "Product Name", "R/I", "Qty", "Rate", "Product Amount"],
        ...selected.flatMap(({ item }, index) => {
          const invoice = invoices.find(row => row.source.billNo === item.invoiceBillNo)!
          const product = state.products.find(entry => entry.id === item.productId)
          const line = [item.source.billNoA, invoice.source.billDate, item.source.billNoC, product?.name ?? "",
            item.source.ri, item.quantity, item.ratePaise / 100, item.amountPaise / 100]
          return index % 3 === 0 ? [[invoice.source.partyName], line] : [line]
        }),
      ])
      return
    }
    downloadCsv("miracle-fictional-invoice-template.csv", [
      invoiceColumns, ...importFixture(today).slice(0, 3).map(invoice => invoiceSourceValues(invoice.source)),
    ])
  }

  return <>
    <PageHeader title="Import Data" description={isItems ? "Match product lines to verified invoices for product and category reporting." :
      "Preview the Miracle invoice workflow with a fictional sample batch."}
      actions={<Button variant="outline" onClick={downloadTemplate}><Download /> Sample CSV template</Button>} />
    {selector}
    <div className="feedback info"><Info size={17} /><span>Simulation only. Each report previews a built-in fictional sample.
      {isItems && " Confirm the Invoice Report sample first to link its item detail lines."}</span></div>
    <DataFreshness scope={report} />
    {error && <p className="feedback error" role="alert">{error}</p>}
    {result && <p className="feedback success" role="status"><Check size={17} />{result}</p>}

    <Panel title={REPORT_TYPES[report]} description="Choose an Excel export or run the simulation with the built-in sample. Workbook contents stay on your device.">
      <div className={"drop-zone" + (dragging ? " dragging" : "")}
        onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true) }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={event => { event.preventDefault(); setDragging(false); if (!busy) chooseFile(event.dataTransfer.files[0]) }}>
        <span className="drop-icon"><UploadCloud size={24} /></span>
        <strong>Drag and drop an Excel file here</strong>
        <p>Supported formats <b>XLS</b> and <b>XLSX</b></p>
        <input ref={input} type="file" className="sr-only" aria-label="Select an Excel workbook" tabIndex={-1} accept=".xls,.xlsx"
          onChange={event => { chooseFile(event.target.files?.[0]); event.target.value = "" }} />
        <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}><FileSpreadsheet /> Select file</Button>
        {filename && <div className="selected-file"><span>{filename}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Remove selected file" onClick={() => { setFilename(""); setPreview(undefined) }} disabled={busy}><X /></Button></div>}
      </div>
      <div className="panel-actions"><Button onClick={() => void simulate()} disabled={busy}><UploadCloud /> {busy && !preview ? "Preparing preview…" : "Simulate Import"}</Button></div>
    </Panel>

    {preview && <Panel title="Import preview" description={"Review validation and duplicate checks before adding " + units + "."}
      action={<Button onClick={() => void confirm()} disabled={busy || !preview.added}>{busy ? "Importing…" : "Confirm Import"}</Button>}>
      <div className="import-summary">
        <span><Status>Ready</Status><strong>{preview.added}</strong> new {units}</span>
        <span><Status>Duplicate</Status><strong>{preview.duplicates}</strong> skipped</span>
        <span><Status>Invalid</Status><strong>{preview.rejected}</strong> rejected</span>
      </div>
      <div className="table-scroll" role="region" aria-label="Import preview" tabIndex={0}>
        {preview.reportType === "invoice" ? <table className="data-table">
          <caption className="sr-only">Validation results for fictional invoices</caption>
          <thead><tr><th>Bill No</th><th>Bill Date</th><th>Customer</th><th>Net Amount</th><th>Validation</th><th>Details</th></tr></thead>
          <tbody>{preview.rows.map(({ invoice: { source }, status, message }, index) => <tr key={index}>
            <td>{source.billNo || "—"}</td><td>{date(source.billDate)}</td><td>{source.partyName}</td>
            <td>{inr(calculateAmounts(source).net)}</td><td><Status>{status}</Status></td><td>{message}</td>
          </tr>)}</tbody>
        </table> : <table className="data-table">
          <caption className="sr-only">Validation results for fictional item details</caption>
          <thead><tr><th>Bill No (A)</th><th>Bill No (C)</th><th>Product</th><th>Qty</th><th>Product Amount</th><th>Validation</th><th>Details</th></tr></thead>
          <tbody>{preview.rows.map(({ item, status, message }) => <tr key={item.id}>
            <td>{item.source.billNoA}</td><td>{item.source.billNoC}</td>
            <td>{state.products.find(product => product.id === item.productId)?.name ?? item.productId}</td>
            <td>{item.quantity}</td><td>{inr(item.amountPaise)}</td><td><Status>{status}</Status></td><td>{message}</td>
          </tr>)}</tbody>
        </table>}
      </div>
    </Panel>}

    <Panel title="Import history" description="Confirmed simulations from this browser.">
      {history.length === 0 ? <Empty title="No imports yet" detail="Confirmed simulated imports for this report will be listed here." /> :
        <div className="table-scroll">
          <table className="data-table"><caption className="sr-only">Simulated import history</caption>
            <thead><tr><th>Source</th><th>Imported at (IST)</th><th>Added</th><th>Duplicates</th><th>Rejected</th></tr></thead>
            <tbody>{history.map(item => <tr key={item.id}>
              <td><span className="inline-actions"><FileSpreadsheet size={15} />{item.fileName}</span></td>
              <td><span className="inline-actions"><Clock3 size={14} />{date(kolkataDate(new Date(item.importedAt)))} · {importTime.format(new Date(item.importedAt))}</span></td>
              <td>{item.added}</td><td>{item.duplicates}</td><td>{item.rejected}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </Panel>
  </>
}
