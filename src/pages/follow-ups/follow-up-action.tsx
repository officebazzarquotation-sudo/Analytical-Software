import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Copy, Pencil, PhoneCall, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Select, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { followUpSchema, parseMobileNumbers } from "@/domain/follow-ups/follow-ups"
import { actionForResponse, actionOptions, actionOutcome, recommendedAction, responseGroups, tabLabel } from "@/domain/follow-ups/workflow"
import type { CustomerResponse, NextAction } from "@/domain/follow-ups/workflow"
import type { FollowUpRow } from "@/domain/follow-ups/follow-ups"
import { COMMUNICATION_METHODS, FOLLOW_UP_PEOPLE } from "@/domain/types"
import type { CommunicationMethod, FollowUpInput } from "@/domain/types"
import { FollowUpReasonDetails, presentReasons, useReasonPresentation } from "./follow-up-reasons"
import { MethodLabel } from "./contact-attribution"
import { ConversationHistory, PurchaseHistory } from "./workspace-history"

export type WorkspaceEntry = "record" | "reasons" | "purchase" | "history"

export function FollowUpAction({ row, primary = false, entry = "record", reasonLabel, onSaved }: {
  row: FollowUpRow; primary?: boolean; entry?: WorkspaceEntry; reasonLabel?: string; onSaved?: () => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <Button ref={trigger} variant={reasonLabel ? "ghost" : primary ? "default" : "outline"} size={primary ? "default" : "sm"}
      className={reasonLabel ? "reason-trigger" : undefined} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {entry === "reasons" ? reasonLabel ?? "View follow-up reasons" : <><PhoneCall aria-hidden="true" />Update Follow-up</>}
    </Button>
    {open && <FollowUpWorkspace row={row} entry={entry} onClose={() => {
      setOpen(false)
      requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
    }} onSaved={onSaved} />}
  </>
}

export function FollowUpReasonCell({ row }: { row: FollowUpRow }) {
  const ordered = useReasonPresentation(row)
  const first = ordered.find(item => row.reasons.some(reason => reason.id === item.reason.id))
  const count = row.reasons.length - 1
  return <div className="follow-up-reason">
    <strong>{first?.label ?? "Customer communication"}</strong>
    <FollowUpAction row={row} entry="reasons" reasonLabel={count > 0 ? "+" + count + " more reasons" : "View details"} />
  </div>
}

export function FollowUpWorkspace({ row, entry = "record", onClose, onSaved }: {
  row: FollowUpRow; entry?: WorkspaceEntry; onClose: () => void; onSaved?: () => void
}) {
  const { repository, commit, today, date, overview, state } = useDemo()
  const account = useMemo(() => overview.find(customer => customer.customer.id === row.customer.id)!, [overview, row.customer.id])
  const [section, setSection] = useState<WorkspaceEntry>(entry === "reasons" ? "record" : entry)
  const [showReasons, setShowReasons] = useState(entry === "reasons")
  const [purchaseDate] = useState(row.activity.last)
  const [reasonIds] = useState(() => row.allReasons.map(reason => reason.id))
  const [mobileBefore, setMobileBefore] = useState(() => row.customer.mobileNumbers ?? [])
  const [mobileText, setMobileText] = useState(() => mobileBefore.join("\n"))
  const [editMobiles, setEditMobiles] = useState(false)
  const [mobileError, setMobileError] = useState("")
  const [feedback, setFeedback] = useState("")
  const [person, setPerson] = useState("")
  const [customName, setCustomName] = useState("")
  const [method, setMethod] = useState<CommunicationMethod | "">("")
  const [response, setResponse] = useState<CustomerResponse | "">("")
  const [action, setAction] = useState<NextAction | "">("")
  const [changeAction, setChangeAction] = useState(false)
  const [contactDate, setContactDate] = useState(today)
  const [remarks, setRemarks] = useState("")
  const [callback, setCallback] = useState("")
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof FollowUpInput | "action", string>>>({})
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [discard, setDiscard] = useState(false)
  const savingRef = useRef(false)
  const [submissionId] = useState(() => globalThis.crypto.randomUUID())
  const formId = useId()
  const closeButton = useRef<HTMLButtonElement>(null)
  const reasonButton = useRef<HTMLElement>(null)
  const discardButton = useRef<HTMLButtonElement>(null)
  const mobileDirty = mobileText !== mobileBefore.join("\n")
  const dirty = Boolean(person || customName || method || response || action || callback || remarks || contactDate !== today || mobileDirty)
  const outcome = response && action ? actionOutcome(response, action, callback, today) : undefined
  const events = useMemo(() => state.followUps.filter(event => event.customerId === row.customer.id), [state.followUps, row.customer.id])
  const reasonDetails = useMemo(() => showReasons ? presentReasons(row, account.purchase) : [], [showReasons, row, account])
  const last = events.findLast(event => event.contactDate === row.lastContact)

  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) { event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  useEffect(() => { if (discard) discardButton.current?.focus() }, [discard])

  function requestClose() {
    if (savingRef.current) return
    if (dirty) setDiscard(true)
    else onClose()
  }

  function mobileEdit() {
    const parsed = parseMobileNumbers(mobileText)
    if (!parsed.success) {
      setMobileError(parsed.error.issues[0].message)
      setEditMobiles(true)
      return null
    }
    setMobileError("")
    return { before: mobileBefore, after: parsed.data }
  }

  async function saveMobiles() {
    if (savingRef.current) return
    const edit = mobileEdit()
    if (!edit) return
    savingRef.current = true
    setSaving(true)
    try {
      commit(await repository.saveCustomerMobiles(row.customer.id, edit))
      setMobileBefore(edit.after)
      setMobileText(edit.after.join("\n"))
      setEditMobiles(false)
      setFeedback("Mobile numbers saved.")
    } catch (problem) { setMobileError(messageOf(problem)) }
    finally { savingRef.current = false; setSaving(false) }
  }

  async function save() {
    if (savingRef.current) return
    const result = followUpSchema(today).safeParse({
      followUpBy: person === "custom" ? customName : person,
      communicationMethod: method, contactDate, response, remarks,
      nextDate: outcome?.nextDate ?? "", status: outcome?.status ?? "Contacted",
    })
    const messages = result.success ? {} : Object.fromEntries(result.error.issues.map(issue => [issue.path[0], issue.message]))
    setFieldErrors({ ...messages, ...(!action && response ? { action: "Choose what to do next." } : {}) })
    const edit = mobileDirty ? mobileEdit() : undefined
    if (!result.success || !outcome || edit === null) return
    setError("")
    savingRef.current = true
    setSaving(true)
    try {
      const next = await repository.saveFollowUp(row.customer.id, purchaseDate, result.data, reasonIds, edit, submissionId)
      commit(next)
      onClose()
      onSaved?.()
    } catch (problem) {
      savingRef.current = false
      setSaving(false)
      setError(messageOf(problem))
    }
  }

  async function copyMobile(mobile: string) {
    try { await navigator.clipboard.writeText(mobile); setFeedback("Mobile number copied.") }
    catch { setFeedback("Select the mobile number to copy it manually.") }
  }

  return <Dialog open onOpenChange={open => { if (!open) requestClose() }}>
    <DialogContent className="follow-up-drawer" placement="right" showCloseButton={false}
      onOpenAutoFocus={event => { event.preventDefault(); (entry === "reasons" ? reasonButton.current : closeButton.current)?.focus() }}
      onCloseAutoFocus={event => event.preventDefault()}
      onEscapeKeyDown={event => { event.preventDefault(); if (discard) setDiscard(false); else requestClose() }}
      onInteractOutside={event => { event.preventDefault(); requestClose() }}>
      <header className="workspace-header">
        <div className="workspace-title">
          <div><DialogTitle>{row.customer.name}</DialogTitle><DialogDescription>Customer follow-up workspace</DialogDescription></div>
          <Button ref={closeButton} aria-label="Close workspace" variant="ghost" size="icon-sm" onClick={requestClose}><X /></Button>
        </div>
        <div className="workspace-contact">
          <Status>{tabLabel(row.tab)}</Status>
          <div className="inline-actions">
            {mobileBefore.length ? mobileBefore.map(mobile => <span className="inline-actions" key={mobile}>{mobile}
              <Button type="button" variant="ghost" size="icon-xs" title="Copy mobile number" aria-label={"Copy " + mobile} onClick={() => void copyMobile(mobile)}><Copy /></Button>
            </span>) : <span className="cell-note">Mobile number missing</span>}
            <Button type="button" variant="ghost" size="icon-xs" title="Edit mobile numbers" aria-label="Edit mobile numbers" aria-expanded={editMobiles} onClick={() => setEditMobiles(!editMobiles)}><Pencil /></Button>
          </div>
        </div>
        {last && <p className="workspace-last-contact">Last contact {date(row.lastContact)} · {last.followUpBy ?? "Not recorded"} · {last.communicationMethod ?? "Not recorded"} · {last.response}</p>}
        {!last && <p className="workspace-last-contact">Not contacted</p>}
        {row.nextDate && row.tab !== "completed" && <p className="workspace-last-contact">
          {row.nextDate < today ? "Overdue callback" : row.callbackDue ? "Callback due today" : "Next callback"} {date(row.nextDate)}
        </p>}
        {feedback && <p className="cell-note" role="status">{feedback}</p>}
      </header>
      <div className="workspace-body">
        {editMobiles && <section className="workspace-mobile-edit" aria-label="Manage mobile numbers">
          <Field label="Mobile Number" error={mobileError}>
            <textarea className="control" rows={2} aria-label="Mobile Number" value={mobileText} placeholder="One number per line"
              aria-invalid={Boolean(mobileError)} onChange={event => setMobileText(event.target.value)} />
          </Field>
          <div className="inline-actions"><Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => {
            setMobileText(mobileBefore.join("\n")); setMobileError(""); setEditMobiles(false)
          }}>Cancel mobile edit</Button><Button type="button" size="sm" disabled={saving || !mobileDirty} onClick={() => void saveMobiles()}>Save mobile numbers</Button></div>
        </section>}
        <details className="workspace-reasons" open={showReasons} onToggle={event => setShowReasons(event.currentTarget.open)}>
          <summary ref={element => { reasonButton.current = element }}>Why follow up?</summary>
          {showReasons && <><p className="cell-note">Purchase estimates support the conversation. Customer requirements are confirmed through contact.</p>
            <FollowUpReasonDetails row={row} items={reasonDetails} /></>}
        </details>
        <Tabs value={section} onValueChange={value => setSection(value as WorkspaceEntry)}>
          <TabsList variant="line" aria-label="Customer workspace">
            <TabsTrigger value="record">Record Follow-up</TabsTrigger>
            <TabsTrigger value="purchase">Purchase History</TabsTrigger>
            <TabsTrigger value="history">Conversation History</TabsTrigger>
          </TabsList>
          <TabsContent value="record">
            <form id={formId} className="form-grid workspace-form" noValidate onSubmit={event => { event.preventDefault(); void save() }}>
              <div className="form-columns">
                <Field label="Follow-up By" error={person !== "custom" ? fieldErrors.followUpBy : undefined}><Select aria-label="Follow-up By"
                  aria-required="true" value={person} onChange={event => setPerson(event.target.value)}>
                  <option value="" disabled>Select person</option>{FOLLOW_UP_PEOPLE.map(name => <option key={name}>{name}</option>)}<option value="custom">Other — Type name</option>
                </Select></Field>
                <Field label="Contact Date" error={fieldErrors.contactDate}><input type="date" className="control" aria-label="Contact Date"
                  max={today} value={contactDate} onChange={event => setContactDate(event.target.value)} /></Field>
              </div>
              {person === "custom" && <Field label="Enter Person Name" error={fieldErrors.followUpBy}><input className="control" aria-label="Enter Person Name" aria-required
                maxLength={100} value={customName} onChange={event => setCustomName(event.target.value)} /></Field>}
              <fieldset className="contact-methods" aria-invalid={Boolean(fieldErrors.communicationMethod)}>
                <legend>Communication Method</legend><div>{COMMUNICATION_METHODS.map(option => <label key={option}>
                  <input type="radio" name={formId + "-method"} value={option} checked={method === option} onChange={() => setMethod(option)} /><MethodLabel method={option} />
                </label>)}</div>
                {fieldErrors.communicationMethod && <small className="field-error">{fieldErrors.communicationMethod}</small>}
              </fieldset>
              <Field label="Customer Response" error={fieldErrors.response}><Select aria-label="Customer Response" aria-required value={response} onChange={event => {
                const value = event.target.value as CustomerResponse
                setResponse(value); setAction(actionForResponse(value)); setChangeAction(value === "No requirement" || value === "Other"); setFieldErrors({})
              }}><option value="" disabled>Select a response</option>
                {responseGroups.map(([name, values]) => <optgroup key={name} label={name}>{values.map(value => <option key={value}>{value}</option>)}</optgroup>)}
              </Select></Field>
              <Field label="Remarks" error={fieldErrors.remarks}><textarea className="control" aria-label="Remarks" rows={2} maxLength={500}
                value={remarks} onChange={event => setRemarks(event.target.value)} /></Field>
              {response && <section className="workspace-next-action">
                <div className="workspace-action-header">
                  <div><small>Recommended Next Action</small><strong>{recommendedAction(response, method)}</strong></div>
                  {response !== "No requirement" && <Button type="button" size="sm" variant="outline" aria-expanded={changeAction}
                    onClick={() => setChangeAction(!changeAction)}>Change Action</Button>}
                </div>
                {(changeAction || !action) && <Field label="Next action" error={fieldErrors.action}><Select aria-label="Next action" value={action} onChange={event => {
                  setAction(event.target.value as NextAction); setFieldErrors({})
                }}><option value="" disabled>Choose an action</option>{Object.entries(actionOptions).filter(([key]) =>
                  response !== "No requirement" || key !== "continue").map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Field>}
                {outcome && <p className="cell-note" aria-live="polite">After saving · {tabLabel(outcome.stage)}{action === "close" ? " · Close current task" : ""}</p>}
                {action === "schedule" && <Field label="Next Follow-up Date" error={fieldErrors.nextDate}>
                  <input aria-label="Next Follow-up Date" className="control" type="date" min={today} value={callback} onChange={event => setCallback(event.target.value)} />
                </Field>}
                {row.nextDate && row.tab !== "completed" && (action !== "schedule" || callback !== row.nextDate) && <p className="cell-note">
                  The callback for {date(row.nextDate)} stays in conversation history.
                </p>}
              </section>}
              {error && <p className="feedback error" role="alert">{error}</p>}
            </form>
          </TabsContent>
          <TabsContent value="purchase"><PurchaseHistory account={account} /></TabsContent>
          <TabsContent value="history"><ConversationHistory events={events} /></TabsContent>
        </Tabs>
      </div>
      <footer className="workspace-footer">
        {discard ? <div className="workspace-discard" role="alert">
          <strong>Discard unsaved changes?</strong>
          <div className="inline-actions"><Button ref={discardButton} variant="outline" onClick={() => setDiscard(false)}>Keep editing</Button>
            <Button variant="destructive" onClick={onClose}>Discard changes</Button></div>
        </div> : <div className="inline-actions">
          <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>{section === "record" ? "Cancel" : "Close"}</Button>
          {section === "record" && <Button form={formId} type="submit" disabled={saving}>{saving ? "Saving…" : "Save Follow-up"}</Button>}
        </div>}
      </footer>
    </DialogContent>
  </Dialog>
}
