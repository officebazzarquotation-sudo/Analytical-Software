import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, Check, Copy, ExternalLink, Mail, Sparkles, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import {
  EMAIL_TEMPLATES,
  isInternalEmail,
  isValidCustomerEmail,
  renderEmailTemplate,
  suggestEmailTemplate,
  type EmailTemplateKey,
} from "@/domain/follow-ups/email-templates"
import type { V2CustomerRecord } from "@/domain/follow-ups/v2"
import {
  fetchCustomerEmailContext,
  logCustomerEmailApi,
  type CustomerEmailContext,
} from "@/repositories/neon-repository"

export interface EmailComposerProps {
  customerId: string
  companyName: string
  initialEmail?: string
  record?: V2CustomerRecord
  staffName: string
  senderCompany?: string
  onClose: () => void
  onLogged?: (message: string) => void
}

const ZOHO_MAIL_IN_URL = "https://workplace.zoho.in/#mail_app/mail/folder/inbox"

function normalizeSenderCompany(raw?: string): string {
  const clean = raw?.trim() ?? ""
  if (!clean || /^ob analytical software$/i.test(clean)) return "Office Bazzar"
  return clean
}

function normalizeStaffSignature(raw?: string): string {
  const clean = raw?.trim() ?? ""
  if (!clean || /^staff$/i.test(clean)) return "Team Office Bazzar"
  return clean
}

function buildMailtoUrl(to: string, cc: string, subject: string, body: string): string {
  const params = new URLSearchParams()
  if (cc.trim()) params.set("cc", cc.trim())
  params.set("subject", subject)
  params.set("body", body)
  // URLSearchParams encodes spaces as '+', which some mail clients display literally.
  return `mailto:${encodeURIComponent(to.trim())}?${params.toString().replace(/\+/g, "%20")}`
}

function triggerMailtoSameTab(href: string) {
  // Using a direct anchor click (no target="_blank") prevents Chrome from spawning a blank mailto tab.
  const link = document.createElement("a")
  link.href = href
  link.style.display = "none"
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export function EmailComposer({
  customerId,
  companyName,
  initialEmail = "",
  record,
  staffName,
  senderCompany = "Office Bazzar",
  onClose,
  onLogged,
}: EmailComposerProps) {
  const { authMode, authUser, state, date, commit } = useDemo()
  const isNeon = authMode === "neon"

  const suggested = useMemo(() => suggestEmailTemplate(record), [record])
  const topProducts = useMemo(() => {
    const bills = new Set(state.invoices.filter(i => i.customerId === customerId).map(i => i.source.billNo))
    if (bills.size === 0) return ""
    const productById = new Map(state.products.map(p => [p.id, p.name]))
    const counts = new Map<string, number>()
    for (const item of state.invoiceItems) {
      if (!bills.has(item.invoiceBillNo)) continue
      const name = productById.get(item.productId)
      if (!name) continue
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([name]) => name)
      .join(", ")
  }, [state.invoices, state.invoiceItems, state.products, customerId])

  const lastPurchaseFormatted = record?.lastPurchaseDate ? date(record.lastPurchaseDate) : ""
  const resolvedSender = normalizeSenderCompany(senderCompany)
  const effectiveStaffName = normalizeStaffSignature(staffName || authUser?.name)

  const [ctx, setCtx] = useState<CustomerEmailContext | null>(null)
  const [loadingCtx, setLoadingCtx] = useState(isNeon)
  const [ctxError, setCtxError] = useState("")

  const [templateKey, setTemplateKey] = useState<EmailTemplateKey>(suggested.key)
  const [occasion, setOccasion] = useState("New Year")
  const [toEmail, setToEmail] = useState(initialEmail.trim())
  const [ccList, setCcList] = useState<string[]>([])
  const [manualCc, setManualCc] = useState("")
  const [saveEmail, setSaveEmail] = useState(!initialEmail.trim())

  const initialRendered = useMemo(() => renderEmailTemplate(suggested, {
    companyName,
    lastPurchaseDate: lastPurchaseFormatted,
    staffName: effectiveStaffName,
    topProducts,
    occasion: "New Year",
    senderCompany: resolvedSender,
  }), [suggested, companyName, lastPurchaseFormatted, effectiveStaffName, topProducts, resolvedSender])

  const [subject, setSubject] = useState(initialRendered.subject)
  const [body, setBody] = useState(initialRendered.body)
  const [manuallyEdited, setManuallyEdited] = useState(false)

  const [copiedField, setCopiedField] = useState<"" | "to" | "subject" | "body" | "all">("")
  const [statusNote, setStatusNote] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!isNeon) return
    let active = true
    setLoadingCtx(true)
    setCtxError("")
    fetchCustomerEmailContext(customerId, initialEmail || undefined)
      .then(data => {
        if (!active) return
        setCtx(data)
        if (data.email && !initialEmail.trim()) {
          setToEmail(data.email)
          setSaveEmail(false)
        } else if (data.email) {
          setSaveEmail(false)
        }
        if (data.contactPerson && !manuallyEdited) {
          const tpl = EMAIL_TEMPLATES.find(t => t.key === templateKey) ?? suggested
          const next = renderEmailTemplate(tpl, {
            companyName,
            contactPerson: data.contactPerson,
            lastPurchaseDate: lastPurchaseFormatted,
            staffName: effectiveStaffName,
            topProducts,
            occasion,
            senderCompany: resolvedSender,
          })
          setSubject(next.subject)
          setBody(next.body)
        }
      })
      .catch(err => {
        if (active) setCtxError(messageOf(err))
      })
      .finally(() => {
        if (active) setLoadingCtx(false)
      })
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId, isNeon])

  function applyTemplate(nextKey: EmailTemplateKey, nextOccasion = occasion) {
    setTemplateKey(nextKey)
    const tpl = EMAIL_TEMPLATES.find(t => t.key === nextKey) ?? suggested
    const rendered = renderEmailTemplate(tpl, {
      companyName,
      contactPerson: ctx?.contactPerson,
      lastPurchaseDate: lastPurchaseFormatted,
      staffName: effectiveStaffName,
      topProducts,
      occasion: nextOccasion,
      senderCompany: resolvedSender,
    })
    setSubject(rendered.subject)
    setBody(rendered.body)
    setManuallyEdited(false)
    setError("")
  }

  function toggleAltCc(email: string) {
    setCcList(prev => prev.includes(email) ? prev.filter(e => e !== email) : [...prev, email])
  }

  const trimmedTo = toEmail.trim().toLowerCase()
  const savedEmail = (ctx?.email ?? initialEmail).trim().toLowerCase()
  const toIsInternal = trimmedTo.length > 0 && isInternalEmail(trimmedTo)
  const toIsValid = trimmedTo.length > 0 && isValidCustomerEmail(trimmedTo) && !toIsInternal
  const unsubscribed = Boolean(ctx?.unsubscribed && trimmedTo === savedEmail)
  const canOfferSave = isNeon && toIsValid && trimmedTo !== savedEmail

  const ccValue = [...ccList, ...manualCc.split(/[,;\s]+/).map(s => s.trim()).filter(Boolean)]
    .filter((v, idx, arr) => isValidCustomerEmail(v) && !isInternalEmail(v) && v.toLowerCase() !== trimmedTo && arr.indexOf(v) === idx)
    .join(", ")

  const selectedTemplate = EMAIL_TEMPLATES.find(t => t.key === templateKey) ?? suggested
  const isSuggested = selectedTemplate.key === suggested.key

  async function copyValue(value: string, field: "to" | "subject" | "body" | "all", note?: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedField(field)
      if (note) setStatusNote(note)
      setTimeout(() => setCopiedField(""), 2000)
    } catch {
      setError("Could not copy automatically. Select and copy the text manually.")
    }
  }

  function validateRecipient(): boolean {
    if (!trimmedTo) {
      setError("Enter the customer's email address first.")
      return false
    }
    if (toIsInternal) {
      setError("Internal @officebazzar.com emails cannot be emailed as customers.")
      return false
    }
    if (!isValidCustomerEmail(trimmedTo)) {
      setError("Enter a valid company email address.")
      return false
    }
    if (unsubscribed) {
      setError("This email address has unsubscribed. Do not send marketing emails.")
      return false
    }
    if (!subject.trim()) {
      setError("Enter an email subject.")
      return false
    }
    setError("")
    return true
  }

  async function handleOpenZohoMail() {
    if (!validateRecipient()) return
    try {
      await navigator.clipboard.writeText(body)
      setCopiedField("body")
      setStatusNote("Message copied! Paste into Zoho Mail, then click 'Mark Sent & Log' after sending.")
      setTimeout(() => setCopiedField(""), 2500)
    } catch {
      setStatusNote("Zoho Mail opened. Use Copy buttons for Subject and Message, then click 'Mark Sent & Log' after sending.")
    }
    window.open(ZOHO_MAIL_IN_URL, "_blank", "noopener,noreferrer")
  }

  function handleOpenHandler() {
    if (!validateRecipient()) return
    const href = buildMailtoUrl(trimmedTo, ccValue, subject.trim(), body)
    triggerMailtoSameTab(href)
    setStatusNote("Mail compose triggered. After you actually send it in Zoho Mail, click 'Mark Sent & Log'.")
  }

  async function handleMarkSentAndLog() {
    if (!validateRecipient()) return
    if (!isNeon) {
      onLogged?.(`Logged email for ${companyName} (demo mode).`)
      onClose()
      return
    }
    setSubmitting(true)
    try {
      const updated = await logCustomerEmailApi({
        customerId,
        toEmail: trimmedTo,
        subject: subject.trim(),
        templateKey,
        followUpBy: effectiveStaffName,
        saveEmail: canOfferSave && saveEmail,
        purchaseDate: record?.lastPurchaseDate ?? null,
      })
      if (updated) commit(updated)
      onLogged?.(`Email logged to ${companyName}’s history${canOfferSave && saveEmail ? " (email saved)" : ""}.`)
      onClose()
    } catch (err) {
      setError(messageOf(err))
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !submitting) onClose() }}>
      <DialogContent className="email-composer-dialog" showCloseButton={false}>
        <header className="email-composer-header">
          <div>
            <DialogTitle className="email-composer-title">
              <Mail size={18} aria-hidden="true" />
              <span>Compose Email</span>
            </DialogTitle>
            <DialogDescription>
              {companyName}
              {ctx?.contactPerson ? ` · Attn: ${ctx.contactPerson}` : ""}
              {ctx?.valueTier ? ` · ${ctx.valueTier}` : ""}
            </DialogDescription>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Close email composer" onClick={onClose}>
            <X />
          </Button>
        </header>

        <div className="email-composer-body">
          {loadingCtx && <p className="cell-note">Loading saved customer email…</p>}
          {ctxError && <p className="feedback error" role="alert">{ctxError}</p>}

          {unsubscribed && (
            <div className="email-banner email-banner-danger" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>This contact has unsubscribed. Do not send emails to {trimmedTo}.</span>
            </div>
          )}

          {!unsubscribed && ctx?.recentEmail && (
            <div className="email-banner email-banner-warn" role="status">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>
                An email was already logged to <strong>{ctx.recentEmail.email}</strong> on {date(ctx.recentEmail.date)} (within the last 7 days).
              </span>
            </div>
          )}

          <div className="email-template-row">
            <Field label="Email Template">
              <Select
                aria-label="Email Template"
                value={templateKey}
                onChange={e => applyTemplate(e.target.value as EmailTemplateKey)}
              >
                {EMAIL_TEMPLATES.map(tpl => (
                  <option key={tpl.key} value={tpl.key}>
                    {tpl.label} — {tpl.categoryLabel}{tpl.key === suggested.key ? " (Suggested)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            {isSuggested && (
              <span className="email-suggested-pill">
                <Sparkles size={12} aria-hidden="true" />
                Suggested · {selectedTemplate.categoryLabel}
              </span>
            )}
          </div>

          {templateKey === "festival-wishes" && (
            <Field label="Occasion">
              <input
                type="text"
                className="control"
                maxLength={60}
                value={occasion}
                placeholder="e.g., Diwali, Pongal, New Year"
                onChange={e => {
                  const val = e.target.value
                  setOccasion(val)
                  if (!manuallyEdited) applyTemplate("festival-wishes", val)
                }}
              />
            </Field>
          )}

          <Field
            label="To (Company Email)"
            error={
              toIsInternal
                ? "Internal @officebazzar.com emails cannot be used as customer recipients."
                : trimmedTo && !isValidCustomerEmail(trimmedTo)
                  ? "Enter a valid email address."
                  : undefined
            }
          >
            <div className="email-input-with-copy">
              <input
                type="email"
                className="control"
                placeholder="name@company.com"
                value={toEmail}
                onChange={e => {
                  setToEmail(e.target.value)
                  setError("")
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                title="Copy email address"
                aria-label="Copy recipient email"
                disabled={!trimmedTo}
                onClick={() => void copyValue(trimmedTo, "to", "Recipient email copied.")}
              >
                {copiedField === "to" ? <Check size={14} /> : <Copy size={14} />}
              </Button>
            </div>
          </Field>

          {canOfferSave && (
            <label className="email-save-check">
              <input
                type="checkbox"
                checked={saveEmail}
                onChange={e => setSaveEmail(e.target.checked)}
              />
              <span>Save this email for future follow-ups</span>
            </label>
          )}

          {(ctx?.altEmails?.length ?? 0) > 0 && (
            <div className="email-alt-row">
              <small className="cell-note">Add CC:</small>
              {ctx!.altEmails.map(alt => {
                const active = ccList.includes(alt)
                return (
                  <button
                    key={alt}
                    type="button"
                    className={"email-cc-chip" + (active ? " active" : "")}
                    onClick={() => toggleAltCc(alt)}
                  >
                    {active ? "✓ " : "+ "}{alt}
                  </button>
                )
              })}
            </div>
          )}

          <Field label="CC (optional)">
            <input
              type="text"
              className="control"
              placeholder="Comma-separated extra emails"
              value={manualCc}
              onChange={e => setManualCc(e.target.value)}
            />
          </Field>

          <Field label="Subject">
            <div className="email-input-with-copy">
              <input
                type="text"
                className="control"
                maxLength={240}
                value={subject}
                onChange={e => {
                  setSubject(e.target.value)
                  setManuallyEdited(true)
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                title="Copy subject"
                aria-label="Copy email subject"
                disabled={!subject.trim()}
                onClick={() => void copyValue(subject, "subject", "Subject copied.")}
              >
                {copiedField === "subject" ? <Check size={14} /> : <Copy size={14} />}
              </Button>
            </div>
          </Field>

          <Field label="Message">
            <textarea
              className="control email-message-box"
              rows={9}
              value={body}
              onChange={e => {
                setBody(e.target.value)
                setManuallyEdited(true)
              }}
            />
          </Field>

          {statusNote && <p className="feedback success" role="status">{statusNote}</p>}

          {!ctx?.zohoConfigured && (
            <p className="cell-note email-zoho-note">
              Using Zoho Mail? Click <strong>Open Zoho Mail</strong> (message auto-copied) to paste &amp; send — or enable <em>Settings → System → Mail To Handlers</em> in Zoho Mail once so <strong>Zoho Compose</strong> opens pre-filled. Only click <strong>Mark Sent &amp; Log</strong> after sending.
            </p>
          )}

          {error && <p className="feedback error" role="alert">{error}</p>}
        </div>

        <footer className="email-composer-footer">
          <div className="inline-actions">
            <Button type="button" variant="outline" size="sm" onClick={() => void copyValue(body, "body", "Message body copied.")}>
              {copiedField === "body" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copiedField === "body" ? "Copied" : "Copy Body"}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!toIsValid || unsubscribed} onClick={handleOpenHandler} title="Requires Zoho Mail To Handler enabled once in Zoho Settings">
              <Mail size={14} aria-hidden="true" />
              Zoho Compose
            </Button>
          </div>
          <div className="inline-actions">
            <Button type="button" variant="outline" size="sm" disabled={!toIsValid || unsubscribed} onClick={() => void handleOpenZohoMail()}>
              <ExternalLink size={14} aria-hidden="true" />
              Open Zoho Mail
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={submitting || !toIsValid || unsubscribed}
              onClick={() => void handleMarkSentAndLog()}
            >
              <Check size={14} aria-hidden="true" />
              {submitting ? "Logging…" : "Mark Sent & Log"}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
