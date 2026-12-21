import { useRef, useState } from "react"
import { kolkataDate } from "@/domain/dates"
import { Link, useSearchParams } from "react-router-dom"
import { Check, Download, FileSpreadsheet, Info, UploadCloud, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { PageHeader, Panel } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DataFreshness } from "@/components/data-freshness"
import { importFixture } from "@/data/demo/seed"
import { invoiceColumns, invoiceSourceValues } from "@/domain/financial/invoices"
import { REPORT_TYPES, type ReportType } from "@/domain/products/types"
import { previewItemImport, sampleFiles, type ImportPreview } from "@/services/imports"
import { downloadCsv } from "@/utils/csv"
import { ImportPreviewPanel } from "./import-preview"
import { ImportHistory } from "./import-history"
import { WorkbookUpload } from "./workbook-upload"

const reportOptions = Object.keys(REPORT_TYPES) as ReportType[]

const reports = {
  invoice: { frequency: "Recurring", description: "Invoice totals and tax from Miracle for sales and customer activity.",
    unit: "invoices", to: "/sales", link: "View Sales Analysis" },
  items: { frequency: "Recurring", description: "Product transactions from Miracle for product, category and customer purchase reports. Import the matching Invoice Report first.",
    unit: "item lines", to: "/products", link: "View Product Analysis" },
  mobiles: { frequency: "One-time setup", description: "Match PARTY NAME to an existing customer and import MOBILE. Use follow-ups for day-to-day edits.",
    unit: "customer contact lists", to: "/customers", link: "View Customer Analysis" },
} as const

export function ImportData() {
  const [params, setParams] = useSearchParams()
  const report = reportOptions.find(type => type === params.get("report")) ?? "invoice"
  const { state, today, date, repository } = useDemo()
  const contactRun = state.imports.find(run => run.reportType === "mobiles")

  function downloadTemplate() {
    const invoices = importFixture(today)
    if (report === "items") {
      downloadCsv("miracle-fictional-item-detail-template.csv", [
        ["Bill No (A)", "Bill Date", "Bill No (C)", "Product Name", "R/I", "Qty", "Rate", "Product Amount"],
        ...previewItemImport(state, today).rows.slice(0, 9).flatMap(({ item, product, invoice }, index) => {
          const sample = invoice ?? invoices.find(row => row.source.billNo === item.invoiceBillNo)!
          const line = [item.source.billNoA, sample.source.billDate, item.source.billNoC, product?.name ?? "",
            item.source.ri, item.quantity, item.ratePaise / 100, item.amountPaise / 100]
          return index % 3 === 0 ? [[sample.source.partyName], line] : [line]
        }),
      ])
    } else {
      downloadCsv("miracle-fictional-invoice-template.csv", [invoiceColumns, ...invoices.slice(0, 3).map(invoice => invoiceSourceValues(invoice.source))])
    }
  }

  if (state.mode === "live") return <div className="import-page">
    <PageHeader title="Import Data" description="Import Excel reports and review workspace coverage and history." />
    <DataFreshness />
    {repository.workbook && <WorkbookUpload api={repository.workbook} />}
    <ImportHistory />
  </div>

  return <div className="import-page">
    <PageHeader title="Import Data" description="Import business reports and update sales, product and customer analysis."
      actions={report !== "mobiles" && <Button variant="outline" onClick={downloadTemplate}><Download /> Sample CSV template</Button>} />
    <div className="feedback info"><Info size={17} /><span><strong>Demo Mode.</strong> Validation runs on a built-in fictional sample.
      Selected workbooks are never opened, uploaded or saved. Their name and size appear only in this session.</span></div>
    <Panel title="Select report type" className="report-panel">
      <Tabs value={report} onValueChange={value => setParams(value === "invoice" ? {} : { report: value }, { replace: true })}>
        <div className="tabs-heading"><TabsList variant="line" aria-label="Import report type">
          {reportOptions.map(type => <TabsTrigger key={type} value={type}>{REPORT_TYPES[type]}</TabsTrigger>)}
        </TabsList></div>
      </Tabs>
      <div className="import-report-info">
        <p><strong>{reports[report].frequency}</strong> · XLS or XLSX</p>
        <p>{reports[report].description}</p>
        {report === "mobiles" && <p>{contactRun
          ? "Initial mobile number setup completed on " + date(kolkataDate(new Date(contactRun.importedAt))) + ". You can run a reviewed correction."
          : "Initial mobile number setup has not been performed."}</p>}
      </div>
    </Panel>
    {report !== "mobiles" && <DataFreshness scope={report} />}
    <ReportImport key={report} report={report} />
    <ImportHistory />
  </div>
}

function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + " B"
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB"
  return (bytes / (1024 * 1024)).toFixed(1) + " MB"
}

function ReportImport({ report }: { report: ReportType }) {
  const { repository, commit } = useDemo()
  const [file, setFile] = useState<{ name: string; size: number }>()
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<ImportPreview>()
  const [replacements, setReplacements] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState("")
  const locked = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  function clearPreview() {
    setPreview(undefined)
    setReplacements([])
    setError("")
  }

  function chooseFile(selected?: File) {
    if (!selected || locked.current) return
    clearPreview()
    setResult("")
    if (!/\.xlsx?$/i.test(selected.name)) {
      setError("Choose an XLS or XLSX workbook.")
      setFile(undefined)
      return
    }
    setFile({ name: selected.name, size: selected.size })
  }

  async function simulate() {
    if (locked.current) return
    locked.current = true
    clearPreview()
    setBusy(true)
    setResult("")
    try { setPreview(await repository.previewImport(report)) }
    catch (problem) { setError(messageOf(problem)) }
    finally { locked.current = false; setBusy(false) }
  }

  async function confirm() {
    if (!preview || locked.current) return
    locked.current = true
    setBusy(true)
    setError("")
    try {
      const next = await repository.confirmImport(report, { preview, replacements })
      commit(next)
      const run = next.imports[0]
      const excluded = (run.total ?? preview.total) - run.added
      setResult(run.added + " fictional " + reports[report].unit + (report === "mobiles" ? " updated" : " added") +
        " · " + excluded + " excluded.")
      setPreview(undefined)
      setReplacements([])
      setFile(undefined)
    } catch (problem) { setError(messageOf(problem)) }
    finally { locked.current = false; setBusy(false) }
  }

  return <>
    {!preview && error && <p className="feedback error" role="alert">{error}</p>}
    {result && <p className="feedback success" role="status"><Check size={17} /><span>{result}{" "}
      <Link className="text-link" to={reports[report].to}>{reports[report].link}</Link></span></p>}
    <Panel title="Upload, validate and preview" description={"Selected report · " + REPORT_TYPES[report]}>
      <div className={"drop-zone" + (dragging ? " dragging" : "")}
        onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true) }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={event => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0]) }}>
        <span className="drop-icon"><UploadCloud size={24} /></span>
        <strong>Drag and drop an Excel file here</strong>
        <p>Choose a file to try the upload step, or simulate with the built-in sample.</p>
        <input ref={input} type="file" className="sr-only" aria-label="Select an Excel workbook" tabIndex={-1} accept=".xls,.xlsx"
          onChange={event => { chooseFile(event.target.files?.[0]); event.target.value = "" }} />
        <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <FileSpreadsheet /> {file ? "Select different file" : "Select file"}
        </Button>
        {file && <div className="selected-file"><span>{file.name} · {fileSize(file.size)}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Remove selected file" onClick={() => { setFile(undefined); clearPreview() }} disabled={busy}><X /></Button>
        </div>}
      </div>
      <div className="panel-actions"><Button onClick={() => void simulate()} disabled={busy}><UploadCloud /> {busy && !preview ? "Preparing preview…" : "Simulate Import"}</Button></div>
    </Panel>
    {preview && <ImportPreviewPanel preview={preview} fileName={file?.name ?? sampleFiles[report]}
      replacements={replacements} setReplacements={setReplacements} busy={busy} error={error}
      onConfirm={() => void confirm()} onCancel={clearPreview} />}
  </>
}
