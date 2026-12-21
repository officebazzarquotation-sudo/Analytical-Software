import { useRef, useState } from "react"
import { Trash2 } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { REPORT_TYPES } from "@/domain/products/types"
import type { ImportDeletion, ImportDeletionPreview, ImportRecord } from "@/domain/types"

export function DeleteImport({ record, time, onDeleted }: { record: ImportRecord; time: string; onDeleted: (result: ImportDeletion) => void }) {
  const { repository, date, commit } = useDemo()
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<ImportDeletionPreview>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const operation = useRef(false)
  const version = useRef(0)

  function changeOpen(value: boolean) {
    if (operation.current) return
    setOpen(value)
    const request = ++version.current
    if (!value || !repository.previewImportDeletion) return
    setPreview(undefined)
    setError("")
    void repository.previewImportDeletion(record.id).then(result => {
      if (request === version.current) setPreview(result)
    }).catch(problem => {
      if (request === version.current) setError(messageOf(problem))
    })
  }

  async function confirm() {
    if (operation.current || !preview || preview.blocked || !repository.confirmImportDeletion) return
    operation.current = true
    setSaving(true)
    setError("")
    try {
      const next = await repository.confirmImportDeletion(record.id, preview.revision)
      const result = next.deletedImports?.find(entry => entry.record.id === record.id)
      if (result) onDeleted(result)
      setOpen(false)
      commit(next)
    } catch (problem) {
      setError(messageOf(problem))
    } finally {
      operation.current = false
      setSaving(false)
    }
  }

  if (!repository.previewImportDeletion || !repository.confirmImportDeletion) return null
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive"
      aria-label="Delete Import" title="Delete Import"><Trash2 aria-hidden="true" /></Button></DialogTrigger>
    <DialogContent showCloseButton={false}>
      <DialogHeader><DialogTitle>Delete Import</DialogTitle>
        <DialogDescription>Review the transactions and dependencies before reversing this import.</DialogDescription>
      </DialogHeader>
      <dl className="invoice-fields">
        <div><dt>Report type</dt><dd>{REPORT_TYPES[record.reportType]}</dd></div>
        <div><dt>Source report</dt><dd>{record.fileName}</dd></div>
        <div><dt>Imported at (IST)</dt><dd>{time}</dd></div>
        <div><dt>Report date range</dt><dd>{record.reportedFrom && record.reportedTo ? date(record.reportedFrom) + " to " + date(record.reportedTo) : "Not recorded"}</dd></div>
        <div><dt>Originally accepted</dt><dd>{record.added}</dd></div>
        <div><dt>Eligible for deletion</dt><dd>{preview?.eligible ?? "—"}</dd></div>
        <div><dt>Shared records preserved</dt><dd>{preview?.shared ?? "—"}</dd></div>
        <div><dt>Dependent item lines</dt><dd>{preview?.dependent ?? "—"}</dd></div>
      </dl>
      {!preview && !error && <p role="status">Checking import provenance…</p>}
      {preview && <p className={preview.blocked ? "feedback error" : "feedback freshness-warning"} role={preview.blocked ? "alert" : undefined}>
        {preview.blocked ?? "This removes eligible transactions from analytical reports. A local recovery backup is created before the change is saved."}
      </p>}
      {error && <p className="feedback error" role="alert">{error}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={saving} onClick={() => changeOpen(false)}>Cancel</Button>
        <Button variant="destructive" disabled={!preview || Boolean(preview.blocked) || saving} onClick={() => void confirm()}>
          {saving ? "Deleting…" : "Delete Import"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
