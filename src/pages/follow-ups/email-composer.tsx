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

function buildMailtoUrl(to: string, cc: string, subject: string, body: string): string {
  const params = new URLSearchParams()
  if (cc.trim()) params.set("cc", cc.trim())
  params.set("subject", subject)
  params.set("body", body)
  // URLSearchParams encodes spaces as '+', which some mail clients display literally.
  return `mailto:${encodeURIComponent(to.trim())}?${params.toString().replace(/\+/g, "%20")}`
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
  const effectiveStaffName = staffName.trim() || authUser?.name || "Team Office Bazzar"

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
    senderCompany,
  }), [suggested, companyName, lastPurchaseFormatted, effectiveStaffName, topProducts, senderCompany])

  const [subject, setSubject] = useState(initialRendered.subject)
  const [body, setBody] = useState(initialRendered.body)
  const [manuallyEdited, setManuallyEdited] = useState(false)

  const [copied, setCopied] = useState(false)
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
            senderCompany,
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
      senderCompany,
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

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError("Could not copy automatically. Select and copy the text manually.")
    }
  }

  async function handleOpenAndLog() {
    if (!trimmedTo) {
      setError("Enter the customer's email address first.")
      return
    }
    if (toIsInternal) {
      setError("Internal @officebazzar.com emails cannot be emailed as customers.")
      return
    }
    if (!isValidCustomerEmail(trimmedTo)) {
      setError("Enter a valid company email address.")
      return
    }
    if (unsubscribed) {
      setError("This email address has unsubscribed. Do not send marketing emails.")
      return
    }
    if (!subject.trim()) {
      setError("Enter an email subject.")
      return
    }

    setError("")
    const href = buildMailtoUrl(trimmedTo, ccValue, subject.trim(), body)
    window.open(href, "_blank", "noopener,noreferrer")

    if (!isNeon) {
      onLogged?.(`Opened email draft for ${companyName} in your mail app.`)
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
      onLogged?.(`Email opened & logged to ${companyName}’s history${canOfferSave && saveEmail ? " (email saved)" : ""}.`)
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

          {!ctx?.zohoConfigured && (
            <p className="cell-note email-zoho-note">
              Direct Zoho Mail sending activates automatically once Office Bazzar Zoho credentials are added.
            </p>
          )}

          {error && <p className="feedback error" role="alert">{error}</p>}
        </div>

        <footer className="email-composer-footer">
          <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? "Copied" : "Copy Email"}
          </Button>
          <div className="inline-actions">
            <Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={submitting || !toIsValid || unsubscribed}
              onClick={() => void handleOpenAndLog()}
            >
              <ExternalLink size={14} aria-hidden="true" />
              {submitting ? "Logging…" : isNeon ? "Open in Mail App & Log" : "Open in Mail App"}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
