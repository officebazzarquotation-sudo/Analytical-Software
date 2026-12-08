import { useState } from "react"
import { Pencil, PhoneCall } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { followUpSchema } from "@/domain/follow-ups/follow-ups"
import type { FollowUpRow } from "@/domain/follow-ups/follow-ups"
import { FOLLOW_UP_STATUSES, RESPONSES } from "@/domain/types"
import type { FollowUpInput } from "@/domain/types"

export function FollowUpAction({ row, primary = false, onSaved }: { row: FollowUpRow; primary?: boolean; onSaved?: () => void }) {
  const [open, setOpen] = useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button variant={primary ? "default" : "outline"} size={primary ? "default" : "sm"}>
        {primary ? <PhoneCall /> : <Pencil />} Update Follow-up
      </Button>
    </DialogTrigger>
    {open && <FollowUpEditor row={row} afterSave={() => { setOpen(false); onSaved?.() }} />}
  </Dialog>
}

function FollowUpEditor({ row, afterSave }: { row: FollowUpRow; afterSave: () => void }) {
  const { repository, commit, today } = useDemo()
  const [purchaseDate] = useState(row.activity.last)
  const [reasonIds] = useState(() => row.allReasons.map(reason => reason.id))
  const [form, setForm] = useState<FollowUpInput>({
    contactDate: today, response: "No response", remarks: "",
    nextDate: row.nextDate && row.nextDate >= today ? row.nextDate : "",
    status: row.nextDate && row.nextDate >= today ? "Scheduled" : "Contacted",
  })
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof FollowUpInput, string>>>({})
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function save() {
    const result = followUpSchema(today).safeParse(form)
    if (!result.success) {
      setFieldErrors(Object.fromEntries(result.error.issues.map(issue => [issue.path[0], issue.message])))
      return
    }
    setFieldErrors({})
    setError("")
    setSaving(true)
    try {
      commit(await repository.saveFollowUp(row.customer.id, purchaseDate, result.data, reasonIds))
      afterSave()
    } catch (problem) { setError(messageOf(problem)); setSaving(false) }
  }

  return <DialogContent className="detail-dialog">
    <DialogHeader><DialogTitle>Update follow-up</DialogTitle><DialogDescription>Save this conversation to the customer’s follow-up history.</DialogDescription></DialogHeader>
    <form className="form-grid" onSubmit={e => { e.preventDefault(); void save() }}>
      <Field label="Customer Name"><input className="control" value={row.customer.name} readOnly /></Field>
      <div className="form-columns">
        <Field label="Contact Date" error={fieldErrors.contactDate}>
          <input className="control" type="date" required max={today} value={form.contactDate} onChange={e => setForm({ ...form, contactDate: e.target.value })} />
        </Field>
        <Field label="Customer Response" error={fieldErrors.response}><Select value={form.response} onChange={e => setForm({ ...form, response: e.target.value as FollowUpInput["response"] })}>
          {RESPONSES.map(response => <option key={response}>{response}</option>)}
        </Select></Field>
      </div>
      <Field label="Remarks" error={fieldErrors.remarks}><textarea className="control" rows={3} maxLength={500} value={form.remarks}
        placeholder="Add notes from the conversation" onChange={e => setForm({ ...form, remarks: e.target.value })} /></Field>
      <div className="form-columns">
        <Field label="Next Follow-up Date" error={fieldErrors.nextDate}><input className="control" type="date"
          min={form.contactDate || undefined} value={form.nextDate} disabled={form.status === "Completed"}
          onChange={e => setForm({ ...form, nextDate: e.target.value, status: e.target.value ? "Scheduled" : form.status === "Scheduled" ? "Contacted" : form.status })} /></Field>
        <Field label="Status"><Select value={form.status} onChange={e => {
          const status = e.target.value as FollowUpInput["status"]
          setForm({ ...form, status, nextDate: status === "Completed" ? "" : form.nextDate })
        }}>{FOLLOW_UP_STATUSES.map(status => <option key={status}>{status}</option>)}</Select></Field>
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
      <DialogFooter><DialogClose asChild><Button variant="outline" type="button" disabled={saving}>Cancel</Button></DialogClose>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save follow-up"}</Button></DialogFooter>
    </form>
  </DialogContent>
}
