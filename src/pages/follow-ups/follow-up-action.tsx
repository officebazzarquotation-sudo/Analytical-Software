import { useRef, useState } from "react"
import { Pencil, PhoneCall } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { followUpSchema, parseMobileNumbers } from "@/domain/follow-ups/follow-ups"
import { operationalTab, responseWorkflow, tabLabel } from "@/domain/follow-ups/workflow"
import { addDays } from "@/domain/dates"
import type { FollowUpRow } from "@/domain/follow-ups/follow-ups"
import { COMMUNICATION_METHODS, FOLLOW_UP_PEOPLE, FOLLOW_UP_STATUSES, RESPONSES } from "@/domain/types"
import type { CommunicationMethod, FollowUpInput } from "@/domain/types"
import { FollowUpReasonDetails, useReasonPresentation } from "./follow-up-reasons"
import { MethodLabel } from "./contact-attribution"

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
  const { repository, commit, today, date } = useDemo()
  const [purchaseDate] = useState(row.activity.last)
  const [reasonIds] = useState(() => row.allReasons.map(reason => reason.id))
  const [originalMobiles] = useState(() => row.customer.mobileNumbers ?? [])
  const [mobileText, setMobileText] = useState(() => originalMobiles.join("\n"))
  const [mobileError, setMobileError] = useState("")
  const items = useReasonPresentation(row)
  const primary = items.find(item => row.reasons.some(reason => reason.id === item.reason.id))
  const [person, setPerson] = useState("")
  const [customName, setCustomName] = useState("")
  const [method, setMethod] = useState<CommunicationMethod | "">("")
  const [form, setForm] = useState<Omit<FollowUpInput, "followUpBy" | "communicationMethod">>({
    contactDate: today, response: "No response", remarks: "",
    nextDate: row.tab === "scheduled" ? row.nextDate ?? "" : "",
    status: row.tab === "scheduled" ? "Scheduled" : "Contacted",
  })
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof FollowUpInput, string>>>({})
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [submissionId] = useState(() => globalThis.crypto.randomUUID())

  async function save() {
    if (savingRef.current) return
    const result = followUpSchema(today).safeParse({
      ...form, followUpBy: person === "custom" ? customName : person, communicationMethod: method,
    })
    const mobiles = parseMobileNumbers(mobileText)
    setFieldErrors(result.success ? {} : Object.fromEntries(result.error.issues.map(issue => [issue.path[0], issue.message])))
    setMobileError(mobiles.success ? "" : mobiles.error.issues[0].message)
    if (!result.success || !mobiles.success) return
    const mobileEdit = JSON.stringify(mobiles.data) === JSON.stringify(originalMobiles)
      ? undefined : { before: originalMobiles, after: mobiles.data }
    setError("")
    savingRef.current = true
    setSaving(true)
    try {
      commit(await repository.saveFollowUp(row.customer.id, purchaseDate, result.data, reasonIds, mobileEdit, submissionId))
      afterSave()
    } catch (problem) {
      savingRef.current = false
      setSaving(false)
      setError(messageOf(problem))
    }
  }

  return <DialogContent className="detail-dialog follow-up-editor">
    <DialogHeader><DialogTitle>Update follow-up</DialogTitle><DialogDescription>Save this conversation to the customer’s follow-up history.</DialogDescription></DialogHeader>
    <details className="editor-reasons">
      <summary><strong>{primary?.label ?? "No active reason"}</strong><span>View details</span></summary>
      <FollowUpReasonDetails row={row} items={items} />
    </details>
    <form className="form-grid" onSubmit={e => { e.preventDefault(); void save() }}>
      <div className="form-columns">
        <Field label="Customer Name"><input className="control" value={row.customer.name} readOnly /></Field>
        <Field label="Mobile Number" error={mobileError}>
          <textarea className="control" rows={2} aria-label="Mobile Number" value={mobileText} placeholder="One number per line"
            aria-invalid={Boolean(mobileError)} onChange={event => setMobileText(event.target.value)} />
        </Field>
      </div>
      <div className="form-columns">
        <Field label="Follow-up By" error={person !== "custom" ? fieldErrors.followUpBy : undefined}>
          <Select aria-label="Follow-up By" aria-required="true" aria-invalid={Boolean(fieldErrors.followUpBy)} value={person}
            onChange={event => {
              setPerson(event.target.value)
              setFieldErrors(previous => ({ ...previous, followUpBy: undefined }))
            }}>
            <option value="" disabled>Select person</option>
            {FOLLOW_UP_PEOPLE.map(name => <option key={name}>{name}</option>)}
            <option value="custom">Other — Type name</option>
          </Select>
        </Field>
        {person === "custom" && <Field label="Enter Person Name" error={fieldErrors.followUpBy}>
          <input className="control" aria-label="Enter Person Name" aria-required="true" aria-invalid={Boolean(fieldErrors.followUpBy)}
            value={customName} maxLength={100} onChange={event => {
              setCustomName(event.target.value)
              setFieldErrors(previous => ({ ...previous, followUpBy: undefined }))
            }} />
        </Field>}
      </div>
      <fieldset className="contact-methods" aria-invalid={Boolean(fieldErrors.communicationMethod)}
        aria-describedby={fieldErrors.communicationMethod ? "follow-up-method-error" : undefined}>
        <legend>Communication Method</legend>
        <div>{COMMUNICATION_METHODS.map(option => <label key={option}>
          <input type="radio" name="communication-method" value={option} checked={method === option} onChange={() => {
            setMethod(option)
            setFieldErrors(previous => ({ ...previous, communicationMethod: undefined }))
          }} />
          <MethodLabel method={option} />
        </label>)}</div>
        {fieldErrors.communicationMethod && <small className="field-error" id="follow-up-method-error">{fieldErrors.communicationMethod}</small>}
      </fieldset>
      <div className="form-columns">
        <Field label="Contact Date" error={fieldErrors.contactDate}>
          <input className="control" type="date" required max={today} value={form.contactDate} onChange={e => setForm({ ...form, contactDate: e.target.value })} />
        </Field>
        <Field label="Customer Response" error={fieldErrors.response}><Select value={form.response} onChange={e => {
          const response = e.target.value as FollowUpInput["response"]
          const status = responseWorkflow[response].status
          setForm({ ...form, response, status, nextDate: status === "Scheduled" ? form.nextDate : "" })
          setFieldErrors({})
        }}>
          {RESPONSES.map(response => <option key={response}>{response}</option>)}
        </Select></Field>
      </div>
      <Field label="Remarks" error={fieldErrors.remarks}><textarea className="control" rows={2} maxLength={500} value={form.remarks}
        placeholder="Add notes from the conversation" onChange={e => setForm({ ...form, remarks: e.target.value })} /></Field>
      <div className="form-columns">
        <Field label="Status" error={fieldErrors.status}><Select value={form.status} onChange={e => {
          const status = e.target.value as FollowUpInput["status"]
          setForm({ ...form, status, nextDate: status === "Scheduled" ? form.nextDate : "" })
          setFieldErrors({})
        }}>{FOLLOW_UP_STATUSES.filter(status => status !== "Pending").map(status => <option key={status}>{status}</option>)}</Select></Field>
        {form.status === "Scheduled" && <Field label="Next Follow-up Date" error={fieldErrors.nextDate}><input className="control" type="date"
          min={addDays(today, 1)} value={form.nextDate}
          onChange={e => setForm({ ...form, nextDate: e.target.value })} /></Field>}
      </div>
      <div className="cell-note" aria-live="polite">
        <p>Suggested status: {responseWorkflow[form.response].status} · Next action: {responseWorkflow[form.response].action}</p>
        <p>After saving: {tabLabel(operationalTab(form, form.status === "Scheduled"))}{form.status === "Scheduled" && " once a future date is set"}.</p>
        {form.status === "Contacted" && <p>Contacted includes unsuccessful attempts.</p>}
        {row.nextDate && row.tab === "scheduled" && (form.status !== "Scheduled" || form.nextDate !== row.nextDate) &&
          <p>Saving will {form.status === "Scheduled" ? "replace" : "cancel"} the callback for {date(row.nextDate)}. Its date stays in history.</p>}
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
      <DialogFooter><DialogClose asChild><Button variant="outline" type="button" disabled={saving}>Cancel</Button></DialogClose>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save follow-up"}</Button></DialogFooter>
    </form>
  </DialogContent>
}
