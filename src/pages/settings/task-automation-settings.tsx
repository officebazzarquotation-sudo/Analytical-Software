import { useMemo, useState } from "react"
import { CalendarClock, Plus, Save, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, Panel, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { loadNeonWorkspace, saveAutomationConfigApi, updateStaffAutomationApi } from "@/repositories/neon-repository"
import type { AvailabilityStatus, StaffAutomationMember } from "@/domain/types"

const WEEKDAYS = [
  [1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"],
] as const

const AVAILABILITY_LABELS: Record<AvailabilityStatus, string> = {
  available: "Available",
  unavailable: "Unavailable",
  on_leave: "On Leave",
  excluded: "Excluded",
}

export function TaskAutomationSettings() {
  const { state, commit } = useDemo()
  const cfg = state.followUpV2Config
  const staff = useMemo(
    () => (state.staffMembers ?? []).filter(m => m.role === "staff"),
    [state.staffMembers],
  )

  const [automationEnabled, setAutomationEnabled] = useState(cfg?.automationEnabled !== false)
  const [executionTimeIst, setExecutionTimeIst] = useState(cfg?.executionTimeIst ?? "09:00")
  const [workingDays, setWorkingDays] = useState<number[]>(cfg?.workingDays ?? [1, 2, 3, 4, 5, 6])
  const [holidays, setHolidays] = useState<string[]>(cfg?.holidays ?? [])
  const [newHoliday, setNewHoliday] = useState("")
  const [autoAssignEnabled, setAutoAssignEnabled] = useState(cfg?.autoAssignEnabled !== false)
  const [autoCarryForwardEnabled, setAutoCarryForwardEnabled] = useState(cfg?.autoCarryForwardEnabled !== false)
  const [ownershipPreferenceEnabled, setOwnershipPreferenceEnabled] = useState(cfg?.ownershipPreferenceEnabled !== false)
  const [workloadBalancingEnabled, setWorkloadBalancingEnabled] = useState(cfg?.workloadBalancingEnabled !== false)
  const [importReassessmentEnabled, setImportReassessmentEnabled] = useState(cfg?.importReassessmentEnabled !== false)

  const [drafts, setDrafts] = useState<Record<string, Partial<StaffAutomationMember>>>({})
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")

  const totalCapacity = staff.reduce((sum, m) => {
    const d = drafts[m.id] ?? {}
    const enabled = d.automationEnabled ?? m.automationEnabled
    const avail = d.availabilityStatus ?? m.availabilityStatus
    const target = d.dailyTaskTarget ?? m.dailyTaskTarget
    return m.active && enabled && avail === "available" ? sum + target : sum
  }, 0)

  function toggleDay(day: number) {
    setWorkingDays(prev => {
      const next = prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day].sort((a, b) => a - b)
      return next.length ? next : prev
    })
  }

  function addHoliday() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newHoliday)) return
    setHolidays(prev => [...new Set([...prev, newHoliday])].sort())
    setNewHoliday("")
  }

  async function saveGlobal() {
    setBusy(true); setError(""); setStatus("")
    try {
      await saveAutomationConfigApi({
        automationEnabled,
        executionTimeIst,
        holidays,
        autoAssignEnabled,
        autoCarryForwardEnabled,
        ownershipPreferenceEnabled,
        workloadBalancingEnabled,
        importReassessmentEnabled,
      })
      if (state.followUpV2Config) {
        await (await import("@/repositories/neon-repository")).neonRepository.saveFollowUpV2Config?.({
          ...state.followUpV2Config,
          workingDays,
        })
      }
      commit(await loadNeonWorkspace())
      setStatus("Task automation settings saved to Neon PostgreSQL.")
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  async function saveStaffRow(member: StaffAutomationMember) {
    const d = drafts[member.id]
    if (!d) return
    setBusy(true); setError(""); setStatus("")
    try {
      await updateStaffAutomationApi(member.id, {
        dailyTaskTarget: d.dailyTaskTarget ?? member.dailyTaskTarget,
        automationEnabled: d.automationEnabled ?? member.automationEnabled,
        availabilityStatus: d.availabilityStatus ?? member.availabilityStatus,
        allocationRecurring: d.allocationRecurring !== undefined ? d.allocationRecurring : member.allocationRecurring,
        allocationReactivation: d.allocationReactivation !== undefined ? d.allocationReactivation : member.allocationReactivation,
        allocationDevelopment: d.allocationDevelopment !== undefined ? d.allocationDevelopment : member.allocationDevelopment,
      })
      setDrafts(prev => {
        const next = { ...prev }
        delete next[member.id]
        return next
      })
      commit(await loadNeonWorkspace())
      setStatus(`Updated automation settings for ${member.name}.`)
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  return <Panel
    title="Task automation"
    description="Configure daily 9:00 AM IST automated task generation, working days, holidays, and per-staff daily targets. Uses existing accounts from User Accounts & Permissions."
  >
    {status && <p role="status" className="feedback success">{status}</p>}
    {error && <p role="alert" className="feedback error">{error}</p>}

    <div className="v3-auto-grid">
      <div className="v3-auto-toggles">
        <label className="v3-check"><input type="checkbox" checked={automationEnabled} onChange={e => setAutomationEnabled(e.target.checked)} /> Enable daily automated task generation</label>
        <label className="v3-check"><input type="checkbox" checked={autoAssignEnabled} onChange={e => setAutoAssignEnabled(e.target.checked)} /> Automatic intelligent task assignment</label>
        <label className="v3-check"><input type="checkbox" checked={autoCarryForwardEnabled} onChange={e => setAutoCarryForwardEnabled(e.target.checked)} /> Automatic pending task carry-forward</label>
        <label className="v3-check"><input type="checkbox" checked={ownershipPreferenceEnabled} onChange={e => setOwnershipPreferenceEnabled(e.target.checked)} /> Prefer permanent customer owner</label>
        <label className="v3-check"><input type="checkbox" checked={workloadBalancingEnabled} onChange={e => setWorkloadBalancingEnabled(e.target.checked)} /> Balance workload across staff capacity</label>
        <label className="v3-check"><input type="checkbox" checked={importReassessmentEnabled} onChange={e => setImportReassessmentEnabled(e.target.checked)} /> Reassess tasks after invoice import</label>
      </div>

      <div className="v3-schedule-box">
        <div className="form-columns">
          <Field label="Daily execution time (IST)">
            <input type="time" className="control" value={executionTimeIst} onChange={e => setExecutionTimeIst(e.target.value)} />
          </Field>
          <div className="v3-capacity-pill">
            <CalendarClock size={16} aria-hidden="true" />
            <div><small>Active team daily capacity</small><strong>{totalCapacity} tasks / day</strong></div>
          </div>
        </div>
        <small className="cell-note">Vercel Hobby runs daily cron at 03:30 UTC (09:00 AM IST). Non-working days &amp; holidays are automatically skipped.</small>

        <div>
          <small className="v3-field-label">Working days (Asia/Kolkata)</small>
          <div className="v2-weekday-row" style={{ marginTop: 4 }}>
            {WEEKDAYS.map(([day, label]) => (
              <button key={day} type="button" className={"v2-chip" + (workingDays.includes(day) ? " active" : "")}
                aria-pressed={workingDays.includes(day)} onClick={() => toggleDay(day)}>{label}</button>
            ))}
          </div>
        </div>

        <div>
          <small className="v3-field-label">Holidays</small>
          <div className="inline-actions" style={{ marginTop: 4 }}>
            <input type="date" className="control" style={{ maxWidth: 170 }} value={newHoliday} onChange={e => setNewHoliday(e.target.value)} />
            <Button type="button" variant="outline" size="sm" onClick={addHoliday}><Plus size={14} /> Add</Button>
          </div>
          {holidays.length > 0 && (
            <div className="v2-weekday-row" style={{ marginTop: 6 }}>
              {holidays.map(h => (
                <span key={h} className="v2-chip-static inline-actions">
                  {h}
                  <button type="button" className="v3-x-btn" aria-label={`Remove ${h}`} onClick={() => setHolidays(prev => prev.filter(x => x !== h))}><X size={12} /></button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <Button type="button" disabled={busy} onClick={() => void saveGlobal()}>
            <Save size={15} /> {busy ? "Saving…" : "Save automation schedule"}
          </Button>
        </div>
      </div>
    </div>

    <div className="table-scroll" style={{ marginTop: 18 }}>
      <table className="data-table v3-staff-table">
        <thead>
          <tr>
            <th>Staff Member</th>
            <th>Account</th>
            <th>Automation</th>
            <th>Availability</th>
            <th>Daily Target</th>
            <th>Recurring</th>
            <th>Reactivation</th>
            <th>Repeat / Biz Dev</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {staff.map(m => {
            const d = drafts[m.id] ?? {}
            const enabled = d.automationEnabled ?? m.automationEnabled
            const avail = d.availabilityStatus ?? m.availabilityStatus
            const target = d.dailyTaskTarget ?? m.dailyTaskTarget
            const rec = d.allocationRecurring !== undefined ? d.allocationRecurring : m.allocationRecurring
            const reac = d.allocationReactivation !== undefined ? d.allocationReactivation : m.allocationReactivation
            const dev = d.allocationDevelopment !== undefined ? d.allocationDevelopment : m.allocationDevelopment
            const dirty = Boolean(drafts[m.id])
            const setField = <K extends keyof StaffAutomationMember>(k: K, v: StaffAutomationMember[K]) =>
              setDrafts(prev => ({ ...prev, [m.id]: { ...prev[m.id], [k]: v } }))

            return <tr key={m.id}>
              <td><strong>{m.name}</strong></td>
              <td><small className="cell-note">{m.email}{!m.active ? " (Disabled)" : ""}</small></td>
              <td>
                <input type="checkbox" aria-label={`Enable automation for ${m.name}`} checked={enabled}
                  onChange={e => setField("automationEnabled", e.target.checked)} />
              </td>
              <td>
                <Select aria-label={`Availability for ${m.name}`} value={avail}
                  onChange={e => setField("availabilityStatus", e.target.value as AvailabilityStatus)}>
                  {Object.entries(AVAILABILITY_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </Select>
              </td>
              <td>
                <input type="number" className="control v3-num" min={0} max={500} value={target}
                  onChange={e => setField("dailyTaskTarget", Math.max(0, Number(e.target.value) || 0))} />
              </td>
              <td>
                <input type="number" className="control v3-num" min={0} max={500} placeholder="auto" value={rec ?? ""}
                  onChange={e => setField("allocationRecurring", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))} />
              </td>
              <td>
                <input type="number" className="control v3-num" min={0} max={500} placeholder="auto" value={reac ?? ""}
                  onChange={e => setField("allocationReactivation", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))} />
              </td>
              <td>
                <input type="number" className="control v3-num" min={0} max={500} placeholder="auto" value={dev ?? ""}
                  onChange={e => setField("allocationDevelopment", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))} />
              </td>
              <td>
                <Button type="button" size="sm" variant={dirty ? "default" : "outline"} disabled={!dirty || busy}
                  onClick={() => void saveStaffRow(m)}>Save</Button>
              </td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
  </Panel>
}
