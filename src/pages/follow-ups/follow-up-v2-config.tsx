import { useState } from "react"
import { Settings2, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { DEFAULT_V2_CONFIG, normalizeV2Config } from "@/domain/follow-ups/v2"
import { FOLLOW_UP_OUTCOMES, type FollowUpOutcome, type FollowUpV2Config } from "@/domain/types"

const WEEKDAYS = [
  [1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"],
] as const

const EDITABLE_OUTCOMES: FollowUpOutcome[] = [
  "No Response",
  "Customer Busy",
  "No Current Requirement",
  "Quotation Sent",
  "Order Expected",
  "Not Interested",
]

export function FollowUpV2ConfigDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
  const { state, repository, commit } = useDemo()
  const initial = normalizeV2Config(state.followUpV2Config ?? DEFAULT_V2_CONFIG)
  const [config, setConfig] = useState<FollowUpV2Config>(initial)
  const [intervalsText, setIntervalsText] = useState(() => initial.repeatIntervalsDays.join(", "))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  function toggleDay(day: number) {
    setConfig(prev => {
      const exists = prev.workingDays.includes(day)
      const next = exists ? prev.workingDays.filter(d => d !== day) : [...prev.workingDays, day].sort((a, b) => a - b)
      return { ...prev, workingDays: next.length ? next : prev.workingDays }
    })
  }

  function updateRuleDays(outcome: FollowUpOutcome, value: string) {
    const days = Math.max(1, Math.min(365, Math.trunc(Number(value) || 1)))
    setConfig(prev => ({
      ...prev,
      outcomeRules: {
        ...prev.outcomeRules,
        [outcome]: { ...prev.outcomeRules[outcome], days },
      },
    }))
  }

  async function save() {
    if (!repository.saveFollowUpV2Config) {
      setError("V2 configuration persistence requires Neon PostgreSQL mode.")
      return
    }
    const parsedIntervals = intervalsText
      .split(",")
      .map(s => Math.trunc(Number(s.trim())))
      .filter(n => Number.isInteger(n) && n >= 1 && n <= 365)
    if (!parsedIntervals.length) {
      setError("Enter at least one repeat purchase interval in days (e.g. 30, 60, 90, 180).")
      return
    }
    setSaving(true)
    setError("")
    try {
      const next = await repository.saveFollowUpV2Config({
        ...config,
        repeatIntervalsDays: parsedIntervals,
        defaultRepeatIntervalDays: parsedIntervals.includes(config.defaultRepeatIntervalDays)
          ? config.defaultRepeatIntervalDays
          : parsedIntervals[0],
      })
      commit(next)
      onSaved("Follow-up V2 rules saved.")
      onClose()
    } catch (problem) {
      setError(messageOf(problem))
      setSaving(false)
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
    <DialogContent className="follow-up-drawer" placement="right" showCloseButton={false}>
      <header className="workspace-header">
        <div className="workspace-title">
          <div>
            <DialogTitle className="inline-actions"><Settings2 size={18} aria-hidden="true" />Follow-up V2 Rules</DialogTitle>
            <DialogDescription>Owner-only daily targets, repeat intervals, working days &amp; automatic follow-up rules.</DialogDescription>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Close rules" disabled={saving} onClick={onClose}><X /></Button>
        </div>
      </header>
      <div className="workspace-body v2-config-body">
        <section className="v2-config-section">
          <h3>Daily Staff Allocation</h3>
          <div className="v2-config-grid">
            <Field label="Daily target / person">
              <input type="number" className="control" min={1} max={500} value={config.dailyTarget}
                onChange={e => setConfig(p => ({ ...p, dailyTarget: Math.max(1, Number(e.target.value) || 20) }))} />
            </Field>
            <Field label="Recurring quota">
              <input type="number" className="control" min={0} max={500} value={config.allocationRecurring}
                onChange={e => setConfig(p => ({ ...p, allocationRecurring: Math.max(0, Number(e.target.value) || 0) }))} />
            </Field>
            <Field label="Reactivation quota">
              <input type="number" className="control" min={0} max={500} value={config.allocationReactivation}
                onChange={e => setConfig(p => ({ ...p, allocationReactivation: Math.max(0, Number(e.target.value) || 0) }))} />
            </Field>
            <Field label="Repeat / New Biz quota">
              <input type="number" className="control" min={0} max={500} value={config.allocationDevelopment}
                onChange={e => setConfig(p => ({ ...p, allocationDevelopment: Math.max(0, Number(e.target.value) || 0) }))} />
            </Field>
          </div>
          <p className="cell-note">P1 Urgent callbacks and complaints always take precedence even when a daily target is reached.</p>
        </section>

        <section className="v2-config-section">
          <h3>Repeat Purchase Development Intervals</h3>
          <div className="form-columns">
            <Field label="Intervals (days, comma-separated)">
              <input className="control" value={intervalsText} onChange={e => setIntervalsText(e.target.value)} placeholder="30, 60, 90, 180" />
            </Field>
            <Field label="Default eligibility threshold (days)">
              <input type="number" className="control" min={1} max={365} value={config.defaultRepeatIntervalDays}
                onChange={e => setConfig(p => ({ ...p, defaultRepeatIntervalDays: Math.max(1, Number(e.target.value) || 30) }))} />
            </Field>
          </div>
          <p className="cell-note">Applies only to customers with 1 or 2 distinct purchase dates. Does not display predicted cycles.</p>
        </section>

        <section className="v2-config-section">
          <h3>Working Days (Asia/Kolkata)</h3>
          <div className="v2-weekday-row" role="group" aria-label="Working days">
            {WEEKDAYS.map(([day, label]) => {
              const active = config.workingDays.includes(day)
              return <button key={day} type="button" className={"v2-chip" + (active ? " active" : "")}
                aria-pressed={active} onClick={() => toggleDay(day)}>{label}</button>
            })}
          </div>
        </section>

        <section className="v2-config-section">
          <h3>Automatic Follow-up Scheduling Rules</h3>
          <div className="v2-rules-list">
            {FOLLOW_UP_OUTCOMES.filter(o => EDITABLE_OUTCOMES.includes(o)).map(outcome => {
              const rule = config.outcomeRules[outcome]
              const modeLabel = rule.mode === "working_days" ? "working days" : rule.mode === "suspend_days" ? "suspend days" : "calendar days"
              return <div className="v2-rule-row" key={outcome}>
                <div>
                  <strong>{outcome}</strong>
                  <small className="cell-note">{rule.defaultStatus} · {modeLabel}</small>
                </div>
                <input type="number" className="control v2-rule-days" min={1} max={365}
                  aria-label={outcome + " days"} value={rule.days ?? 1}
                  onChange={e => updateRuleDays(outcome, e.target.value)} />
              </div>
            })}
          </div>
        </section>
        {error && <p className="feedback error" role="alert">{error}</p>}
      </div>
      <footer className="workspace-footer">
        <div className="inline-actions">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save Rules"}</Button>
        </div>
      </footer>
    </DialogContent>
  </Dialog>
}
