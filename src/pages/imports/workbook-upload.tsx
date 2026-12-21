import { useEffect, useRef, useState } from "react"
import { FileSpreadsheet, UploadCloud, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Panel, Select } from "@/components/common"
import { DataTable } from "@/components/tables/data-table"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import type { TransactionReportType } from "@/domain/products/types"
import type { WorkbookIssue, WorkbookPreview, WorkbookRepository } from "@/services/workbook-types"

export function WorkbookIssues({ issues }: { issues: WorkbookIssue[] }) {
  return <DataTable caption="Excluded workbook transactions" data={issues} pageSize={12} columns={[
    { header: "Worksheet", accessorKey: "sheet" },
    { header: "Excel row", accessorKey: "row" },
    { header: "Outcome", accessorKey: "outcome" },
    { header: "Reason", accessorKey: "reason" },
  ]} />
}

const labels = { invoice: "Invoice Report / Sale Register - GST", items: "Partywise/Itemwise Detail Report" }

export function WorkbookUpload({ api }: { api: WorkbookRepository }) {
  const { commit } = useDemo()
  const input = useRef<HTMLInputElement>(null)
  const operation = useRef(false)
  const token = useRef("")
  const mounted = useRef(true)
  const [type, setType] = useState<TransactionReportType>("invoice")
  const [file, setFile] = useState<File>()
  const [sheets, setSheets] = useState<string[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [preview, setPreview] = useState<WorkbookPreview>()
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [result, setResult] = useState("")
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (token.current) void api.closeWorkbook(token.current).catch(() => undefined)
    }
  }, [api])

  async function perform(label: string, action: () => Promise<void>) {
    if (operation.current) return
    operation.current = true
    setBusy(label)
    setError("")
    try { await action() }
    catch (problem) { if (mounted.current) setError(messageOf(problem)) }
    finally { operation.current = false; if (mounted.current) setBusy("") }
  }

  async function release() {
    if (token.current) await api.closeWorkbook(token.current)
    token.current = ""
    setFile(undefined)
    setSheets([])
    setSelected([])
    setPreview(undefined)
  }

  function choose(next?: File) {
    if (!next || operation.current) return
    if (!/\.xlsx?$/i.test(next.name) || !next.size || next.size > 24 * 1024 * 1024) {
      setError("Choose a nonempty XLS or XLSX workbook up to 24 MiB.")
      return
    }
    void perform("Reading workbook…", async () => {
      await release()
      setResult("")
      const opened = await api.openWorkbook(next)
      if (!mounted.current) { await api.closeWorkbook(opened.token); return }
      token.current = opened.token
      setFile(next)
      setSheets(opened.sheets)
      setSelected(opened.sheets)
    })
  }

  function validate() {
    if (!token.current || !selected.length) return
    setPreview(undefined)
    void perform("Validating transactions…", async () => {
      const result = await api.previewWorkbook(token.current, type, selected)
      if (mounted.current) setPreview(result)
    })
  }

  function confirm() {
    if (!preview?.counts.added) return
    void perform("Saving the import…", async () => {
      const next = await api.confirmWorkbook(token.current, preview.token)
      commit(next)
      const run = next.imports[0]
      token.current = ""
      if (mounted.current) await release()
      if (mounted.current) setResult(run.added + " records added · " + ((run.total ?? 0) - run.added) +
        " excluded · " + (run.workbook?.status ?? "Completed") + ".")
    })
  }

  return <>
    <Panel title="Import New Report" description="Choose a Miracle Accounting workbook to review and import into this local workspace.">
      <div className="table-tools import-tools">
        <Field label="Report Type"><Select aria-label="Report Type" disabled={Boolean(busy)} value={type} onChange={event => {
          setType(event.target.value as TransactionReportType); setPreview(undefined); setError("")
        }}>
          {Object.entries(labels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </Select></Field>
      </div>
      {type === "items" && <p className="import-report-info">Import the matching invoice report first so product lines can be linked to saved invoices.</p>}
      <div className={"drop-zone" + (dragging ? " dragging" : "")}
        onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); choose(event.dataTransfer.files[0]) }}>
        <span className="drop-icon"><UploadCloud size={24} /></span>
        <strong>Drag and drop an Excel workbook</strong>
        <p>XLS or XLSX · up to 24 MiB</p>
        <input type="file" accept=".xls,.xlsx" className="sr-only" tabIndex={-1} aria-label="Select an Excel workbook" ref={input}
          onChange={event => { choose(event.target.files?.[0]); event.target.value = "" }} />
        <Button variant="outline" disabled={Boolean(busy)} onClick={() => input.current?.click()}>
          <FileSpreadsheet />{file ? "Replace File" : "Browse File"}
        </Button>
        {file && <div className="selected-file"><span>{file.name} · {new Intl.NumberFormat("en-IN").format(file.size)} bytes</span>
          <Button size="icon-xs" variant="ghost" aria-label="Remove selected file" disabled={Boolean(busy)}
            onClick={() => void perform("Removing workbook…", release)}><X /></Button>
        </div>}
      </div>
      {!!sheets.length && <fieldset className="workbook-sheets" disabled={Boolean(busy)}>
        <legend>Worksheets</legend>
        {sheets.map(name => <label key={name}><input type="checkbox" checked={selected.includes(name)} onChange={event => {
          setSelected(previous => event.target.checked ? [...previous, name] : previous.filter(entry => entry !== name))
          setPreview(undefined); setError("")
        }} /> {name}</label>)}
      </fieldset>}
      <div className="panel-actions">
        <Button disabled={!file || !selected.length || Boolean(busy)} onClick={validate}>Validate &amp; Preview</Button>
      </div>
    </Panel>
    {busy && <p className="feedback info" role="status"><progress aria-label={busy} /> {busy}</p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {result && <Panel title="Import Result"><p className="feedback success" role="status">{result}</p></Panel>}
    {preview && <Panel title="Import Preview" description={file?.name + " · " + labels[type]}>
      <p className="import-report-info">Selected worksheets: {preview.sheets.join(", ")}</p>
      <ul className="import-report-info">
        {preview.ranges.map(range => <li key={range.sheet}>{range.sheet} ({range.basis?.toLowerCase()}): {range.from} to {range.to}</li>)}
        {preview.skipped.map(item => <li key={item.sheet}>{item.sheet}: {item.reason}</li>)}
        {preview.warnings.map(warning => <li key={warning}>{warning}</li>)}
      </ul>
      <dl className="invoice-fields import-report-info workbook-counts">
        {Object.entries({ "Total transactions": preview.counts.total, "Eligible new records": preview.counts.added,
          Duplicates: preview.counts.duplicate, Changed: preview.counts.changed, Invalid: preview.counts.invalid,
          Unmatched: preview.counts.unmatched, "Ignored report rows": preview.counts.ignored }).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {preview.sample.length > 0 && <DataTable caption="Sample eligible transactions" data={preview.sample} columns={[
        { header: "Worksheet", accessorKey: "sheet" }, { header: "Excel row", accessorKey: "row" },
        { header: "Bill No", accessorKey: "bill" }, { header: "Bill Date", accessorKey: "day" },
        { header: type === "invoice" ? "Customer" : "Product", accessorKey: "detail" },
      ]} />}
      <div className="panel-actions">
        {!!preview.issues.length && <Dialog>
          <DialogTrigger asChild><Button variant="outline">View Details</Button></DialogTrigger>
          <DialogContent className="detail-dialog"><DialogHeader><DialogTitle>Excluded workbook transactions</DialogTitle>
            <DialogDescription>Review the original worksheet and row numbers.</DialogDescription></DialogHeader>
            <WorkbookIssues issues={preview.issues} />
          </DialogContent>
        </Dialog>}
        <Button variant="outline" disabled={Boolean(busy)} onClick={() => { setPreview(undefined); setError("") }}>Cancel</Button>
        <Button disabled={!preview.counts.added || Boolean(busy)} onClick={confirm}>Confirm Import</Button>
      </div>
    </Panel>}
  </>
}
