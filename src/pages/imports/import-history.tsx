import { useState } from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Field, Panel, Select, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { DataTable } from "@/components/tables/data-table"
import { kolkataDate, TIME_ZONE } from "@/domain/dates"
import { REPORT_TYPES } from "@/domain/products/types"
import type { ImportRecord } from "@/domain/types"

const importTime = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: TIME_ZONE })
const excluded = (record: ImportRecord) => record.duplicates + record.rejected + (record.unmatched ?? 0) + (record.review ?? 0)

export function ImportHistory() {
  const { state, date } = useDemo()
  const [filter, setFilter] = useState("")
  const rows = state.imports.filter(row => !filter || row.reportType === filter)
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
    { header: "Status", cell: () => <Status>Completed</Status> },
    { header: "Details", cell: ({ row }) => <HistoryDetails record={row.original} time={timestamp(row.original.importedAt)} /> },
  ]
  return <Panel title="Import history" description={state.mode === "live" ? "Completed imports, newest first." : "Confirmed simulations, newest first. History records the fictional sample filename."}>
    <div className="table-tools import-tools"><Field label="History report type"><Select value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="">All reports</option>{Object.entries(REPORT_TYPES).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </Select></Field></div>
    <DataTable data={rows} columns={columns} caption={state.mode === "live" ? "Import history" : "Simulated import history"} tableClassName="import-history-table" emptyDetail="No confirmed imports match this view." />
  </Panel>
}

function HistoryDetails({ record, time }: { record: ImportRecord; time: string }) {
  const { date, state } = useDemo()
  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="sm">View details</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>Import history details</DialogTitle><DialogDescription>{REPORT_TYPES[record.reportType]}</DialogDescription></DialogHeader>
      <dl className="invoice-fields">
        <div><dt>{state.mode === "live" ? "Source report" : "Sample filename"}</dt><dd>{record.fileName}</dd></div>
        <div><dt>Completed at (IST)</dt><dd>{time}</dd></div>
        <div><dt>Accepted</dt><dd>{record.added}</dd></div>
        <div><dt>Duplicates</dt><dd>{record.duplicates}</dd></div>
        <div><dt>{record.total === undefined ? "Other excluded rows" : "Rejected"}</dt><dd>{record.rejected}</dd></div>
        <div><dt>Unmatched</dt><dd>{record.unmatched ?? "—"}</dd></div>
        <div><dt>Requires review</dt><dd>{record.review ?? "—"}</dd></div>
        {record.reportType === "mobiles" ? <div><dt>Replacements</dt><dd>{record.replacements ?? 0}</dd></div> : <>
          <div><dt>Latest accepted transaction</dt><dd>{date(record.latestTransaction ?? null)}</dd></div>
          {record.reportedFrom && record.reportedTo && <div><dt>Reported date range</dt><dd>{date(record.reportedFrom)} to {date(record.reportedTo)}</dd></div>}
          <div><dt>Confirmed coverage at import</dt><dd>{record.coverageThrough ? date(record.coverageThrough) : record.reportedFrom ? "Not confirmed" : "Not recorded"}</dd></div>
        </>}
      </dl>
    </DialogContent>
  </Dialog>
}
