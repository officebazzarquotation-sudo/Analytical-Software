import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Copy, Mail, MessageSquare, Pencil, Phone, PhoneCall, Trash2, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Select, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { inr } from "@/domain/financial/invoices"
import { parseMobileNumbers } from "@/domain/follow-ups/follow-ups"
import {
  computeSuggestedFollowUp,
  DEFAULT_V2_CONFIG,
  mapOutcomeToLegacyResponse,
  normalizeV2Config,
  OUTCOME_GROUPS,
  PRIORITY_LABELS,
  SEGMENT_LABELS,
  VERIFICATION_LABELS,
  type V2CustomerRecord,
} from "@/domain/follow-ups/v2"
import { tabLabel } from "@/domain/follow-ups/workflow"
import type { FollowUpRow } from "@/domain/follow-ups/follow-ups"
import {
  COMMUNICATION_METHODS,
  FOLLOW_UP_PEOPLE,
  FOLLOW_UP_STATUSES,
  PRIORITY_LEVELS,
  PROSPECT_REASONS,
  VERIFICATION_STATUSES,
  type CommunicationMethod,
  type FollowUpOutcome,
  type PriorityLevel,
  type ProspectReason,
  type VerificationStatus,
} from "@/domain/types"
import { FollowUpReasonDetails, presentReasons, useReasonPresentation } from "./follow-up-reasons"
import { MethodLabel } from "./contact-attribution"
import { EmailComposer } from "./email-composer"
import { ConversationHistory, PurchaseHistory } from "./workspace-history"
import { eventCommunicationMethods } from "@/domain/types"

export type WorkspaceEntry = "record" | "reasons" | "purchase" | "history"

function digitsOnly(phone: string) {
  return phone.replace(/\D/g, "")
}

function waUrl(phone: string) {
  const digits = digitsOnly(phone)
  if (digits.length < 7) return ""
  return `https://wa.me/${digits.length === 10 ? "91" + digits : digits}`
}

export function FollowUpAction({ row, record, primary = false, entry = "record", reasonLabel, onSaved }: {
  row: FollowUpRow; record?: V2CustomerRecord; primary?: boolean; entry?: WorkspaceEntry; reasonLabel?: string; onSaved?: () => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <Button ref={trigger} variant={reasonLabel ? "ghost" : primary ? "default" : "outline"} size={primary ? "default" : "sm"}
      className={reasonLabel ? "reason-trigger" : undefined} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {entry === "reasons" ? reasonLabel ?? "View follow-up reasons" : <><PhoneCall aria-hidden="true" />Update Follow-up</>}
    </Button>
    {open && <FollowUpWorkspace row={row} record={record} entry={entry} onClose={() => {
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

export function FollowUpWorkspace({
  row,
  record,
  defaultMarketer = "",
  entry = "record",
  onClose,
  onSaved,
}: {
  row: FollowUpRow
  record?: V2CustomerRecord
  defaultMarketer?: string
  entry?: WorkspaceEntry
  onClose: () => void
  onSaved?: () => void
}) {
  const { repository, commit, today, date, overview, state, authUser } = useDemo()
  const isOwner = authUser?.role !== "staff"
  const isIndividualStaffUser = authUser?.role === "staff" && authUser.id !== "staff" && authUser.email.toLowerCase() !== "staff"
  const staffDirectory = useMemo(
    () => (state.staffMembers ?? []).filter(
      m => m.role === "staff" && m.active && m.id !== "staff" && m.email.toLowerCase() !== "staff",
    ),
    [state.staffMembers],
  )
  const config = useMemo(() => normalizeV2Config(state.followUpV2Config ?? DEFAULT_V2_CONFIG), [state.followUpV2Config])
  const account = useMemo(() => overview.find(customer => customer.customer.id === row.customer.id)!, [overview, row.customer.id])
  const meta = state.customerMeta?.[row.customer.id]

  const [section, setSection] = useState<WorkspaceEntry>(entry === "reasons" ? "record" : entry)
  const [showReasons, setShowReasons] = useState(entry === "reasons")
  const [purchaseDate] = useState(row.activity.last)
  const [reasonIds] = useState(() => row.allReasons.map(reason => reason.id))
  const [mobileBefore, setMobileBefore] = useState(() => row.customer.mobileNumbers ?? [])
  const [mobileText, setMobileText] = useState(() => mobileBefore.join("\n"))
  const [emailText, setEmailText] = useState(() => row.customer.email ?? "")
  const [editContact, setEditContact] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [contactError, setContactError] = useState("")
  const [feedback, setFeedback] = useState("")

  // Follow-up form state (18 outcomes + conditional fields)
  // Individual staff accounts are locked to their own authenticated name!
  const lockedPerson = isIndividualStaffUser && authUser ? authUser.name : ""
  const initialPerson = lockedPerson
    ? lockedPerson
    : defaultMarketer && (FOLLOW_UP_PEOPLE as readonly string[]).includes(defaultMarketer)
      ? defaultMarketer
      : defaultMarketer ? "custom" : ""
  const [person, setPerson] = useState(initialPerson)
  const [customName, setCustomName] = useState(lockedPerson ? "" : (initialPerson === "custom" ? defaultMarketer : ""))
  const [method, setMethods] = useState<CommunicationMethod[]>([])
  const toggleMethod = (option: CommunicationMethod) => {
    setMethods(prev => prev.includes(option) ? prev.filter(m => m !== option) : [...prev, option])
    setFieldErrors(prev => prev.communicationMethod ? { ...prev, communicationMethod: "" } : prev)
  }
  const [outcome, setOutcome] = useState<FollowUpOutcome | "">("")
  const [contactDate, setContactDate] = useState(today)
  const [status, setStatus] = useState<typeof FOLLOW_UP_STATUSES[number]>("Contacted")
  const [nextDate, setNextDate] = useState("")
  const [nextTime, setNextTime] = useState("")
  const [nextActionText, setNextActionText] = useState("")
  const [requirements, setRequirements] = useState("")
  const [remarks, setRemarks] = useState("")
  const [priorityDraft, setPriorityDraft] = useState<PriorityLevel | "">(meta?.priorityOverride ?? "")
  const [verificationDraft, setVerificationDraft] = useState<VerificationStatus>(meta?.verificationStatus ?? "unverified")
  const [prospectReasonDraft, setProspectReasonDraft] = useState<ProspectReason | "">(meta?.prospectReason ?? "")
  const [verificationNotes, setVerificationNotes] = useState(meta?.verificationNotes ?? "")
  const [showAllPrevious, setShowAllPrevious] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [discard, setDiscard] = useState(false)
  const savingRef = useRef(false)
  const [submissionId] = useState(() => globalThis.crypto.randomUUID())
  const formId = useId()
  const closeButton = useRef<HTMLButtonElement>(null)
  const reasonButton = useRef<HTMLElement>(null)
  const discardButton = useRef<HTMLButtonElement>(null)

  const contactDirty = mobileText !== mobileBefore.join("\n") || emailText.trim() !== (row.customer.email ?? "").trim()
  const dirty = Boolean(method.length > 0 || outcome || requirements || remarks || nextDate || nextTime || contactDate !== today || contactDirty)
  const events = useMemo(() => state.followUps.filter(event => event.customerId === row.customer.id), [state.followUps, row.customer.id])
  const reasonDetails = useMemo(() => showReasons ? presentReasons(row, account.purchase) : [], [showReasons, row, account])
  const last = events.at(-1)
  const activeTab = record?.tab ?? row.tab
  const showPreviousUpdates = activeTab !== "to-contact" && events.length > 0
  const visiblePrevious = showAllPrevious ? events : events.slice(-3)
  const hiddenPreviousCount = Math.max(0, events.length - visiblePrevious.length)
  const suggestion = useMemo(
    () => outcome ? computeSuggestedFollowUp(outcome, contactDate, config) : null,
    [outcome, contactDate, config],
  )
  const showRequirements = outcome === "Requirement Received" || outcome === "Quotation Requested" || outcome === "Quotation Sent" || outcome === "Order Expected" || Boolean(requirements)
  const isOwnerLockedStatus = !isOwner && (meta?.verificationStatus === "do_not_contact" || meta?.verificationStatus === "business_closed")

  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) { event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  useEffect(() => { if (discard) discardButton.current?.focus() }, [discard])

  function applyOutcome(next: FollowUpOutcome) {
    setOutcome(next)
    const sug = computeSuggestedFollowUp(next, contactDate, config)
    setStatus(sug.status)
    setNextDate(sug.nextDate)
    setNextActionText(sug.nextAction)
    if (sug.verificationStatus) setVerificationDraft(sug.verificationStatus)
    setFieldErrors({})
  }

  function requestClose() {
    if (savingRef.current) return
    if (dirty) setDiscard(true)
    else onClose()
  }

  async function saveContact() {
    if (savingRef.current) return
    const parsed = parseMobileNumbers(mobileText)
    if (!parsed.success) {
      setContactError(parsed.error.issues[0].message)
      return
    }
    setContactError("")
    savingRef.current = true
    setSaving(true)
    try {
      const next = repository.saveCustomerContact
        ? await repository.saveCustomerContact(row.customer.id, parsed.data, emailText.trim())
        : await repository.saveCustomerMobiles(row.customer.id, { before: mobileBefore, after: parsed.data })
      commit(next)
      setMobileBefore(parsed.data)
      setMobileText(parsed.data.join("\n"))
      setEditContact(false)
      setFeedback("Contact details saved.")
    } catch (problem) { setContactError(messageOf(problem)) }
    finally { savingRef.current = false; setSaving(false) }
  }

  async function savePriorityOverride(nextPriority: PriorityLevel | "") {
    if (!isOwner || !repository.overrideCustomerPriority) return
    setSaving(true)
    setError("")
    try {
      commit(await repository.overrideCustomerPriority(row.customer.id, nextPriority || null))
      setPriorityDraft(nextPriority)
      setFeedback(nextPriority ? `Priority overridden to ${nextPriority}.` : "Priority reverted to automatic.")
    } catch (problem) { setError(messageOf(problem)) }
    finally { setSaving(false) }
  }

  async function saveVerification() {
    if (!repository.updateCustomerVerification || isOwnerLockedStatus) return
    setSaving(true)
    setError("")
    try {
      commit(await repository.updateCustomerVerification(row.customer.id, {
        verificationStatus: verificationDraft,
        verificationNotes,
        prospectReason: prospectReasonDraft || null,
        clearSuspension: isOwner && verificationDraft !== "do_not_contact" && verificationDraft !== "business_closed",
      }))
      setFeedback("Verification status updated.")
    } catch (problem) { setError(messageOf(problem)) }
    finally { setSaving(false) }
  }

  async function save() {
    if (savingRef.current) return
    const errors: Record<string, string> = {}
    const followUpBy = (lockedPerson || (person === "custom" ? customName : person)).trim()
    const creditedStaff = isOwner ? staffDirectory.find(m => m.name.toLowerCase() === followUpBy.toLowerCase()) : undefined
    if (!followUpBy) errors.followUpBy = "Select a person or enter a name."
    if (method.length === 0) errors.communicationMethod = "Select at least one communication method."
    if (!outcome) errors.outcome = "Select a follow-up outcome."
    if (!contactDate || contactDate > today) errors.contactDate = "Contact date cannot be in the future."
    if (status === "Scheduled" && !nextDate) errors.nextDate = "Enter a next follow-up date."
    if (status === "Scheduled" && nextDate && nextDate < today) errors.nextDate = "Choose today or a future follow-up date."
    if (status === "Pending") errors.status = "Choose Contacted, Scheduled, or Completed when saving."
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0 || !outcome || method.length === 0) return

    let mobileEditObj: { before: string[]; after: string[] } | undefined
    if (mobileText !== mobileBefore.join("\n")) {
      const parsed = parseMobileNumbers(mobileText)
      if (!parsed.success) {
        setContactError(parsed.error.issues[0].message)
        setEditContact(true)
        return
      }
      mobileEditObj = { before: mobileBefore, after: parsed.data }
    }

    setError("")
    savingRef.current = true
    setSaving(true)
    try {
      const legacyResponse = mapOutcomeToLegacyResponse(outcome)
      const safeNextDate = status === "Scheduled" ? nextDate : ""
      const next = await repository.saveFollowUp(
        row.customer.id,
        purchaseDate,
        {
          followUpBy,
          communicationMethod: method[0],
          communicationMethods: method,
          contactDate,
          response: legacyResponse,
          remarks: remarks.trim(),
          nextDate: safeNextDate,
          status,
          outcome,
          customerRequirements: requirements.trim(),
          nextTime: nextTime.trim(),
          nextAction: nextActionText.trim(),
          priority: record?.priority,
        },
        reasonIds,
        mobileEditObj,
        submissionId,
        {
          outcome,
          customerRequirements: requirements.trim(),
          nextTime: nextTime.trim(),
          nextAction: nextActionText.trim(),
          priority: record?.priority,
          suspendUntil: suggestion?.suspendUntil ?? undefined,
          verificationStatus: suggestion?.verificationStatus,
          autoFollowupDisabled: suggestion?.disableAuto ? true : undefined,
          prospectReason: prospectReasonDraft || undefined,
          expectedLatestEventId: last?.id ?? null,
          ...(creditedStaff ? { creditedUserId: creditedStaff.id } : {}),
        },
      )
      commit(next)
      onClose()
      onSaved?.()
    } catch (problem) {
      savingRef.current = false
      setSaving(false)
      setError(messageOf(problem))
    }
  }

  async function copyText(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setFeedback(label + " copied.") }
    catch { setFeedback("Select text to copy manually.") }
  }

  async function deletePreviousUpdate(eventId: string) {
    if (!isOwner || !repository.deleteFollowUp || deletingId) return
    setError("")
    setDeletingId(eventId)
    try {
      const next = await repository.deleteFollowUp(row.customer.id, eventId)
      commit(next)
      setConfirmDeleteId(null)
      setFeedback("Previous follow-up update deleted.")
    } catch (problem) {
      setError(messageOf(problem))
    } finally {
      setDeletingId(null)
    }
  }

  const primaryMobile = mobileBefore[0]
  const email = row.customer.email?.trim() || ""

  return <Dialog open onOpenChange={open => { if (!open) requestClose() }}>
    <DialogContent className="follow-up-drawer" placement="right" showCloseButton={false}
      onOpenAutoFocus={event => { event.preventDefault(); (entry === "reasons" ? reasonButton.current : closeButton.current)?.focus() }}
      onCloseAutoFocus={event => event.preventDefault()}
      onEscapeKeyDown={event => { event.preventDefault(); if (discard) setDiscard(false); else requestClose() }}
      onInteractOutside={event => { event.preventDefault(); requestClose() }}>
      <header className="workspace-header">
        <div className="workspace-title">
          <div>
            <DialogTitle>{row.customer.name}</DialogTitle>
            <DialogDescription>
              {row.customer.city ? `${row.customer.city} · ` : ""}
              {record ? SEGMENT_LABELS[record.segment] : "Customer workspace"}
              {record?.subCategory === "one-time" ? " (1 purchase date)" : record?.subCategory === "two-date" ? " (2 purchase dates)" : ""}
            </DialogDescription>
          </div>
          <Button ref={closeButton} aria-label="Close workspace" variant="ghost" size="icon-sm" onClick={requestClose}><X /></Button>
        </div>

        <div className="workspace-contact v2-badge-row">
          <Status>{tabLabel(row.tab)}</Status>
          {record && <span className={"v2-prio v2-prio-" + record.priority.toLowerCase()}>
            {PRIORITY_LABELS[record.priority]}{record.prioritySource === "override" ? " *" : ""}
          </span>}
          {record && record.verificationStatus !== "unverified" && <span className="v2-chip-static">{VERIFICATION_LABELS[record.verificationStatus]}</span>}
          {meta?.contactSuspendedUntil && <span className="v2-chip-static">Suspended until {date(meta.contactSuspendedUntil)}</span>}
        </div>

        <div className="v2-contact-shortcuts">
          {primaryMobile ? <>
            <span className="inline-actions">
              <strong>{primaryMobile}</strong>
              <Button type="button" variant="ghost" size="icon-xs" title="Copy mobile" aria-label={"Copy " + primaryMobile} onClick={() => void copyText(primaryMobile, "Mobile number")}><Copy /></Button>
              <a className="v2-shortcut" href={"tel:" + digitsOnly(primaryMobile)} title="Call"><Phone size={13} aria-hidden="true" />Call</a>
              <a className="v2-shortcut" href={waUrl(primaryMobile)} target="_blank" rel="noreferrer" title="WhatsApp"><MessageSquare size={13} aria-hidden="true" />WhatsApp</a>
            </span>
          </> : <span className="cell-note">Mobile missing</span>}
          {email && <span className="inline-actions">
            <span>{email}</span>
            <Button type="button" variant="ghost" size="icon-xs" title="Copy email" aria-label={"Copy " + email} onClick={() => void copyText(email, "Email address")}><Copy /></Button>
          </span>}
          <button type="button" className="v2-shortcut" onClick={() => setEmailOpen(true)} title={email ? "Compose email" : "Compose email (enter manually)"}>
            <Mail size={13} aria-hidden="true" />Email
          </button>
          <Button type="button" variant="ghost" size="icon-xs" title="Edit contact info" aria-label="Edit mobile and email" aria-expanded={editContact} onClick={() => setEditContact(!editContact)}><Pencil /></Button>
        </div>

        {record && <dl className="v2-detail-strip">
          <div><dt>First purchase</dt><dd>{date(record.firstPurchaseDate)}</dd></div>
          <div><dt>Last purchase</dt><dd>{date(record.lastPurchaseDate)}</dd></div>
          <div><dt>Invoices / Dates</dt><dd>{record.invoiceCount} / {record.distinctPurchaseDates}</dd></div>
          {row.activity.expected ? <div><dt>Expected (7d grace)</dt><dd>{date(row.activity.expected)}</dd></div>
            : <div><dt>Days since last</dt><dd>{record.daysSinceLastPurchase ?? "—"}</dd></div>}
          {isOwner && <div><dt>Total value</dt><dd>{inr(account.totals.net)}</dd></div>}
        </dl>}

        {last && <p className="workspace-last-contact">Last contact {date(last.contactDate)} · {last.followUpBy ?? "Not recorded"} · {last.outcome ?? last.response}</p>}
        {feedback && <p className="cell-note" role="status">{feedback}</p>}
      </header>

      <div className="workspace-body">
        {editContact && <section className="workspace-mobile-edit" aria-label="Manage contact details">
          <div className="form-columns">
            <Field label="Mobile Numbers (one per line)" error={contactError}>
              <textarea className="control" rows={2} aria-label="Mobile Number" value={mobileText} onChange={e => setMobileText(e.target.value)} />
            </Field>
            <Field label="Email Address">
              <input className="control" type="email" aria-label="Email Address" value={emailText} placeholder="name@company.com" onChange={e => setEmailText(e.target.value)} />
            </Field>
          </div>
          <div className="inline-actions">
            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => {
              setMobileText(mobileBefore.join("\n")); setEmailText(row.customer.email ?? ""); setContactError(""); setEditContact(false)
            }}>Cancel</Button>
            <Button type="button" size="sm" disabled={saving || !contactDirty} onClick={() => void saveContact()}>Save contact</Button>
          </div>
        </section>}

        <details className="workspace-reasons" open={showReasons} onToggle={event => setShowReasons(event.currentTarget.open)}>
          <summary ref={element => { reasonButton.current = element }}>Why follow up? &amp; Account details</summary>
          {showReasons && <>
            {record?.incompleteHistoryNote && <p className="feedback freshness-warning">{record.incompleteHistoryNote}</p>}
            <p className="cell-note">Purchase estimates support the conversation. Fixed 7-calendar-day grace period applies to 3+ purchase-date recurring cycles only.</p>
            <FollowUpReasonDetails row={row} items={reasonDetails} />
            {(isOwner || record?.segment === "new-business" || meta?.verificationStatus === "invalid_contact") && (
              <div className="v2-verify-box">
                <div className="form-columns">
                  <Field label="Verification Status">
                    <Select aria-label="Verification Status" value={verificationDraft} disabled={isOwnerLockedStatus}
                      onChange={e => setVerificationDraft(e.target.value as VerificationStatus)}>
                      {VERIFICATION_STATUSES.map(vs => <option key={vs} value={vs}>{VERIFICATION_LABELS[vs]}</option>)}
                    </Select>
                  </Field>
                  {record?.segment === "new-business" && <Field label="Prospect Reason">
                    <Select aria-label="Prospect Reason" value={prospectReasonDraft}
                      onChange={e => setProspectReasonDraft(e.target.value as ProspectReason)}>
                      <option value="">Select reason</option>
                      {PROSPECT_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                    </Select>
                  </Field>}
                </div>
                <Field label="Verification Notes">
                  <input className="control" maxLength={500} value={verificationNotes} disabled={isOwnerLockedStatus}
                    onChange={e => setVerificationNotes(e.target.value)} placeholder="Contact verification notes..." />
                </Field>
                <div className="inline-actions">
                  <Button type="button" size="sm" variant="outline" disabled={saving || isOwnerLockedStatus} onClick={() => void saveVerification()}>
                    Update verification
                  </Button>
                  {isOwnerLockedStatus && <small className="cell-note">Only Owner can reverse Do Not Contact / Business Closed.</small>}
                </div>
              </div>
            )}
            {isOwner && repository.overrideCustomerPriority && (
              <div className="v2-override-row">
                <Field label="Owner Priority Override">
                  <Select aria-label="Priority Override" value={priorityDraft}
                    onChange={e => void savePriorityOverride(e.target.value as PriorityLevel | "")}>
                    <option value="">Automatic ({record?.prioritySource === "auto" ? record.priority : "auto"})</option>
                    {PRIORITY_LEVELS.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                  </Select>
                </Field>
              </div>
            )}
          </>}
        </details>

        <Tabs value={section} onValueChange={value => setSection(value as WorkspaceEntry)}>
          <TabsList variant="line" aria-label="Customer workspace">
            <TabsTrigger value="record">Record Follow-up</TabsTrigger>
            <TabsTrigger value="purchase">Purchase History</TabsTrigger>
            <TabsTrigger value="history">History &amp; Audit</TabsTrigger>
          </TabsList>

          <TabsContent value="record">
            {showPreviousUpdates && (
              <section className="workspace-previous-section" aria-label="Previous follow-up updates">
                <div className="workspace-previous-heading">
                  <strong>Previous Follow-up Updates ({events.length})</strong>
                  {hiddenPreviousCount > 0 && (
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => setShowAllPrevious(true)}
                    >
                      Show {hiddenPreviousCount} earlier
                    </button>
                  )}
                  {showAllPrevious && events.length > 3 && (
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => setShowAllPrevious(false)}
                    >
                      Show latest 3
                    </button>
                  )}
                </div>
                <div className="workspace-previous-list">
                  {visiblePrevious.map((ev, idx) => {
                    const updateNumber = events.length - visiblePrevious.length + idx + 1
                    const methods = eventCommunicationMethods(ev)
                    return (
                      <article className="workspace-previous-card" key={ev.id}>
                        <div className="workspace-latest-head">
                          <span className="workspace-previous-meta">
                            <strong>Update #{updateNumber}</strong>
                            <small className="cell-note">
                              {" · "}{date(ev.contactDate)}{" · "}{ev.followUpBy ?? "Not recorded"}
                              {methods.map(m => <span key={m}> · <MethodLabel method={m} /></span>)}
                            </small>
                          </span>
                          <div className="workspace-previous-actions">
                            <Status>{ev.status}</Status>
                            {isOwner && repository.deleteFollowUp && (
                              confirmDeleteId === ev.id ? (
                                <span className="workspace-inline-confirm">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={deletingId === ev.id}
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="destructive"
                                    disabled={deletingId === ev.id}
                                    onClick={() => void deletePreviousUpdate(ev.id)}
                                  >
                                    {deletingId === ev.id ? "Deleting…" : "Delete"}
                                  </Button>
                                </span>
                              ) : (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  className="workspace-delete-btn"
                                  aria-label={`Delete Update #${updateNumber}`}
                                  title="Delete this follow-up update (Owner only)"
                                  onClick={() => setConfirmDeleteId(ev.id)}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                </Button>
                              )
                            )}
                          </div>
                        </div>
                        <div className="workspace-previous-grid">
                          <div className="workspace-previous-field">
                            <span className="workspace-previous-label">Follow-up Outcome</span>
                            <div className="workspace-previous-value">{ev.outcome ?? ev.response}</div>
                          </div>
                          <div className="workspace-previous-field">
                            <span className="workspace-previous-label">Follow-up Notes</span>
                            <div className="workspace-previous-value workspace-previous-notes">
                              {ev.remarks ? ev.remarks : <span className="cell-note">No notes recorded</span>}
                            </div>
                          </div>
                        </div>
                        {ev.customerRequirements && (
                          <p className="workspace-latest-note">
                            <strong>Requirement:</strong> {ev.customerRequirements}
                          </p>
                        )}
                        {ev.nextDate && (
                          <small className="cell-note">
                            Callback: {date(ev.nextDate)}{ev.nextTime ? ` at ${ev.nextTime}` : ""}
                          </small>
                        )}
                      </article>
                    )
                  })}
                </div>
                <div className="workspace-new-update-divider">
                  <span>New Follow-up Update</span>
                </div>
              </section>
            )}
            <form id={formId} className="form-grid workspace-form" noValidate onSubmit={event => { event.preventDefault(); void save() }}>
              <div className="form-columns">
                <Field label="Follow-up By" error={person !== "custom" ? fieldErrors.followUpBy : undefined}>
                  {lockedPerson ? (
                    <input className="control" aria-label="Follow-up By" value={lockedPerson} readOnly disabled
                      title="Automatically populated from your authenticated staff login" />
                  ) : (
                    <Select aria-label="Follow-up By" aria-required="true" value={person} onChange={event => setPerson(event.target.value)}>
                      <option value="" disabled>Select person</option>
                      {staffDirectory.length > 0
                        ? staffDirectory.map(m => <option key={m.id} value={m.name}>{m.name}</option>)
                        : FOLLOW_UP_PEOPLE.map(name => <option key={name}>{name}</option>)}
                      <option value="custom">Other — Type name</option>
                    </Select>
                  )}
                </Field>
                <Field label="Contact Date" error={fieldErrors.contactDate}>
                  <input type="date" className="control" aria-label="Contact Date" max={today} value={contactDate}
                    onChange={event => setContactDate(event.target.value)} />
                </Field>
              </div>

              {person === "custom" && <Field label="Enter Person Name" error={fieldErrors.followUpBy}>
                <input className="control" aria-label="Enter Person Name" aria-required maxLength={100} value={customName}
                  onChange={event => setCustomName(event.target.value)} />
              </Field>}

              <fieldset className="contact-methods" aria-invalid={Boolean(fieldErrors.communicationMethod)}>
                <legend>Communication Method <small className="cell-note">(select one or more)</small></legend>
                <div>{COMMUNICATION_METHODS.map(option => <label key={option}>
                  <input type="checkbox" name={formId + "-method"} value={option} checked={method.includes(option)} onChange={() => toggleMethod(option)} />
                  <MethodLabel method={option} />
                </label>)}</div>
                {fieldErrors.communicationMethod && <small className="field-error">{fieldErrors.communicationMethod}</small>}
              </fieldset>

              <Field label="Follow-up Outcome" error={fieldErrors.outcome}>
                <Select aria-label="Follow-up Outcome" aria-required value={outcome} onChange={event => applyOutcome(event.target.value as FollowUpOutcome)}>
                  <option value="" disabled>Select an outcome</option>
                  {OUTCOME_GROUPS.map(([group, values]) => <optgroup key={group} label={group}>
                    {values.map(value => <option key={value} value={value}>{value}</option>)}
                  </optgroup>)}
                </Select>
              </Field>

              {outcome && suggestion && <section className="workspace-next-action">
                <div className="workspace-action-header">
                  <div>
                    <small>Suggested Next Action (editable)</small>
                    <strong>{suggestion.nextAction}</strong>
                  </div>
                  <Field label="Status" error={fieldErrors.status}>
                    <Select aria-label="Follow-up Status" value={status} onChange={e => setStatus(e.target.value as typeof FOLLOW_UP_STATUSES[number])}>
                      {FOLLOW_UP_STATUSES.filter(s => s !== "Pending").map(s => <option key={s} value={s}>{s}</option>)}
                    </Select>
                  </Field>
                </div>
                {status === "Scheduled" && <div className="form-columns">
                  <Field label="Next Follow-up Date" error={fieldErrors.nextDate}>
                    <input aria-label="Next Follow-up Date" className="control" type="date" min={today} value={nextDate}
                      onChange={e => setNextDate(e.target.value)} />
                  </Field>
                  <Field label="Time (optional)">
                    <input aria-label="Next Follow-up Time" className="control" type="time" value={nextTime}
                      onChange={e => setNextTime(e.target.value)} />
                  </Field>
                </div>}
                <Field label="Next Action">
                  <input className="control" maxLength={160} value={nextActionText} onChange={e => setNextActionText(e.target.value)} />
                </Field>
                {suggestion.suspendUntil && <p className="cell-note">Marketing follow-ups will be suppressed until {date(suggestion.suspendUntil)}.</p>}
                {suggestion.disableAuto && <p className="cell-note">Automatic follow-ups will be disabled for this customer until reversed by Owner.</p>}
              </section>}

              {showRequirements && <Field label="Customer Requirements">
                <textarea className="control" aria-label="Customer Requirements" rows={2} maxLength={1000} value={requirements}
                  onChange={e => setRequirements(e.target.value)} placeholder="Products, quantities, or specifications requested..." />
              </Field>}

              <Field label="Follow-up Notes" error={fieldErrors.remarks}>
                <textarea className="control" aria-label="Remarks" rows={2} maxLength={500} value={remarks}
                  onChange={event => setRemarks(event.target.value)} placeholder="Conversation summary..." />
              </Field>
              {error && <p className="feedback error" role="alert">{error}</p>}
            </form>
          </TabsContent>

          <TabsContent value="purchase"><PurchaseHistory account={account} /></TabsContent>
          <TabsContent value="history"><ConversationHistory events={events} customerId={row.customer.id} /></TabsContent>
        </Tabs>
      </div>

      <footer className="workspace-footer">
        {discard ? <div className="workspace-discard" role="alert">
          <strong>Discard unsaved changes?</strong>
          <div className="inline-actions">
            <Button ref={discardButton} variant="outline" onClick={() => setDiscard(false)}>Keep editing</Button>
            <Button variant="destructive" onClick={onClose}>Discard changes</Button>
          </div>
        </div> : <div className="inline-actions">
          <Button type="button" variant="outline" disabled={saving} onClick={requestClose}>{section === "record" ? "Cancel" : "Close"}</Button>
          {section === "record" && <Button form={formId} type="submit" disabled={saving}>{saving ? "Saving…" : "Save Follow-up"}</Button>}
        </div>}
      </footer>
    </DialogContent>
    {emailOpen && (
      <EmailComposer
        customerId={row.customer.id}
        companyName={row.customer.name}
        initialEmail={email}
        record={record}
        staffName={lockedPerson || (person === "custom" ? customName : person) || (authUser?.name?.toLowerCase() === "staff" ? "" : authUser?.name) || ""}
        senderCompany="Office Bazzar"
        onClose={() => setEmailOpen(false)}
        onLogged={msg => setFeedback(msg)}
      />
    )}
  </Dialog>
}
