import { useEffect, useRef, useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Field, Panel, Select, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { DataTable } from "@/components/tables/data-table"
import { kolkataDate, TIME_ZONE } from "@/domain/dates"
import { REPORT_TYPES } from "@/domain/products/types"
import type { ImportDeletion, ImportRecord } from "@/domain/types"
import { DeleteImport } from "./delete-import"
import { WorkbookIssues } from "./workbook-upload"

const importTime = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: TIME_ZONE })
const excluded = (record: ImportRecord) => record.duplicates + record.rejected + (record.unmatched ?? 0) + (record.review ?? 0)

export function ImportHistory() {
  const { state, date } = useDemo()
  const [filter, setFilter] = useState("")
  const [status, setStatus] = useState("active")
  const [result, setResult] = useState<ImportDeletion>()
  const resultMessage = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (result) resultMessage.current?.focus() }, [result])
  const deleted = new Map(state.deletedImports?.map(entry => [entry.record.id, entry]))
  const rows = (status === "deleted" ? [...deleted.values()].map(entry => entry.record) : state.imports)
    .filter(row => !filter || row.reportType === filter)
  const timestamp = (value: string) => {
    const time = new Date(value)
    return Number.isNaN(time.valueOf()) ? "—" : date(kolkataDate(time)) + " · " + importTime.format(time)
  }
  const columns: ColumnDef<ImportRecord>[] = [
    { header: "Imported at (IST)", accessorKey: "importedAt", cell: ({ row }) => timestamp(row.original.importedAt) },
    { header: "Report Type", accessorFn: row => REPORT_TYPES[row.reportType] },
    { header: state.mode === "live" ? "Source Report" : "Sample Filename", accessorKey: "fileName" },
    { header: "Total Records", accessorFn: row => row.total ?? row.added + excluded(row) },
    { header: "Accepted", accessorKey: "added" },
    { header: "Excluded", accessorFn: excluded },
    { header: "Status", cell: ({ row }) => <Status>{deleted.has(row.original.id) ? "Deleted" : row.original.workbook?.status ?? "Completed"}</Status> },
    { header: "Actions", cell: ({ row }) => {
      const record = row.original
      const audit = deleted.get(record.id)
      const time = timestamp(record.importedAt)
      return <div className="inline-actions">
        <HistoryDetails record={record} time={time} audit={audit} deletedTime={audit ? timestamp(audit.deletedAt) : undefined} />
        {state.mode === "live" && !audit && <DeleteImport record={record} time={time} onDeleted={setResult} />}
      </div>
    } },
  ]
  return <Panel title="Import history" description={state.mode === "live" ? "Saved imports, newest first." : "Confirmed simulations, newest first. History records the fictional sample filename."}>
    {result && <p className="feedback success" role="status" tabIndex={-1} ref={resultMessage}>
      Import deleted. Removed {result.removed} {result.removed === 1 ? "record" : "records"} and preserved {result.shared + result.dependent} shared or dependent {result.shared + result.dependent === 1 ? "record" : "records"}.
    </p>}
    <div className="table-tools import-tools"><Field label="History report type"><Select value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="">All reports</option>{Object.entries(REPORT_TYPES).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </Select></Field>
    {state.mode === "live" && <Field label="History status"><Select aria-label="History status" value={status} onChange={event => setStatus(event.target.value)}>
      <option value="active">Active</option><option value="deleted">Deleted</option>
    </Select></Field>}</div>
    <DataTable data={rows} columns={columns} caption={state.mode === "live" ? "Import history" : "Simulated import history"} tableClassName="import-history-table"
      emptyDetail={status === "deleted" ? "No deleted imports match this view." : "No confirmed imports match this view."} />
  </Panel>
}

function HistoryDetails({ record, time, audit, deletedTime }: { record: ImportRecord; time: string; audit?: ImportDeletion; deletedTime?: string }) {
  const { date, state } = useDemo()
  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="sm">View details</Button></DialogTrigger>
    <DialogContent className="detail-dialog">
      <DialogHeader><DialogTitle>Import history details</DialogTitle><DialogDescription>{REPORT_TYPES[record.reportType]}</DialogDescription></DialogHeader>
      <dl className="invoice-fields">
        <div><dt>{state.mode === "live" ? "Source report" : "Sample filename"}</dt><dd>{record.fileName}</dd></div>
        <div><dt>Completed at (IST)</dt><dd>{time}</dd></div>
        {audit && <>
          <div><dt>Deleted at (IST)</dt><dd>{deletedTime}</dd></div>
          <div><dt>Records removed</dt><dd>{audit.removed}</dd></div>
          <div><dt>Shared records preserved</dt><dd>{audit.shared}</dd></div>
          <div><dt>Dependent item lines preserved</dt><dd>{audit.dependent}</dd></div>
          <div><dt>Local recovery backup</dt><dd>{audit.backup}</dd></div>
        </>}
        <div><dt>Accepted</dt><dd>{record.added}</dd></div>
        <div><dt>Duplicates</dt><dd>{record.duplicates}</dd></div>
        <div><dt>{record.workbook ? "Invalid" : record.total === undefined ? "Other excluded rows" : "Rejected"}</dt><dd>{record.rejected}</dd></div>
        <div><dt>Unmatched</dt><dd>{record.unmatched ?? "—"}</dd></div>
        <div><dt>{record.workbook ? "Changed" : "Requires review"}</dt><dd>{record.review ?? "—"}</dd></div>
        {record.workbook && <>
          <div><dt>Worksheets</dt><dd>{record.workbook.sheets.join(", ")}</dd></div>
          <div><dt>Ignored report rows</dt><dd>{record.workbook.ignored}</dd></div>
        </>}
        {record.reportType === "mobiles" ? <div><dt>Replacements</dt><dd>{record.replacements ?? 0}</dd></div> : <>
          <div><dt>Latest accepted transaction</dt><dd>{date(record.latestTransaction ?? null)}</dd></div>
          {record.reportedFrom && record.reportedTo && <div><dt>Reported date range</dt><dd>{date(record.reportedFrom)} to {date(record.reportedTo)}</dd></div>}
          <div><dt>Confirmed coverage at import</dt><dd>{record.coverageThrough ? date(record.coverageThrough) : record.reportedFrom ? "Not confirmed" : "Not recorded"}</dd></div>
        </>}
      </dl>
      {record.workbook && <>
        {record.workbook.ranges.map(range => <p key={range.sheet}>{range.sheet}{range.basis ? " (" + range.basis.toLowerCase() + ")" : ""}: {date(range.from)} to {date(range.to)}</p>)}
        {record.workbook.skipped.map(item => <p key={item.sheet}>{item.sheet}: {item.reason}</p>)}
        {!!record.workbook.issues.length && <WorkbookIssues issues={record.workbook.issues} />}
      </>}
    </DialogContent>
  </Dialog>
}
