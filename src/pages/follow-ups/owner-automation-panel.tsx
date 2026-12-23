import { useMemo, useState } from "react"
import { Bot, Eye, History, Pause, Play, RefreshCw, X } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { buildStaffCapacityStates } from "@/domain/follow-ups/automation"
import { DEFAULT_V2_CONFIG, normalizeV2Config } from "@/domain/follow-ups/v2"
import {
  executeAutomationRun,
  loadNeonWorkspace,
  previewAutomationRun,
  saveAutomationConfigApi,
} from "@/repositories/neon-repository"

export function OwnerAutomationPanel({
  eligibleCount,
  onSelectStaff,
}: {
  eligibleCount: number
  onSelectStaff: (userId: string, staffName: string) => void
}) {
  const { state, commit, today } = useDemo()
  const cfg = normalizeV2Config(state.followUpV2Config ?? DEFAULT_V2_CONFIG)
  const staff = useMemo(
    () => (state.staffMembers ?? []).filter(m => m.role === "staff"),
    [state.staffMembers],
  )
  const tasks = state.autoTasks ?? []
  const runs = state.automationRuns ?? []

  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState("")
  const [error, setError] = useState("")
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewAutomationRun>> | null>(null)
  const [showHistory, setShowHistory] = useState(false)

  const capacityStates = useMemo(
    () => buildStaffCapacityStates(staff, tasks, cfg, today),
    [staff, tasks, cfg, today],
  )

  const metrics = useMemo(() => {
    let assignedToday = 0
    let completedToday = 0
    let pending = 0
    let carriedForward = 0
    let overdueCallbacks = 0
    let urgent = 0
    let totalTarget = 0
    let remainingCapacity = 0
    let activeStaff = 0
    let onLeave = 0

    for (const m of staff) {
      if (m.automationEnabled && m.active && m.availabilityStatus === "available") {
        activeStaff++
        totalTarget += m.dailyTaskTarget
      } else if (m.automationEnabled && m.availabilityStatus !== "available") {
        onLeave++
      }
      const s = capacityStates.get(m.id)
      if (!s) continue
      assignedToday += s.assignedTodayCount
      completedToday += s.completedTodayIds.size
      pending += s.existingActionableIds.size
      carriedForward += s.carriedForwardIds.size
      remainingCapacity += s.remainingCapacity
    }

    for (const t of tasks) {
      if (t.status === "Completed") continue
      if (t.nextDate && t.nextDate < today) overdueCallbacks++
      if (t.priority === "P1") urgent++
    }

    const assignedCustomers = new Set(tasks.filter(t => t.status !== "Completed").map(t => t.customerId))
    const unassignedBacklog = Math.max(0, eligibleCount - assignedCustomers.size)
    return { assignedToday, completedToday, pending, carriedForward, overdueCallbacks, urgent, totalTarget, remainingCapacity, activeStaff, onLeave, unassignedBacklog }
  }, [staff, tasks, capacityStates, eligibleCount, today])

  const lastOk = runs.find(r => r.status === "completed" || r.status === "partial")
  const lastFail = runs.find(r => r.status === "failed")
  const enabled = cfg.automationEnabled !== false

  async function runPreview() {
    setBusy(true); setError(""); setFeedback("")
    try {
      const res = await previewAutomationRun()
      setPreview(res)
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  async function runNow() {
    if (!window.confirm("Run automated task generation and staff assignment now?")) return
    setBusy(true); setError(""); setFeedback("")
    try {
      const res = await executeAutomationRun()
      const next = await loadNeonWorkspace()
      commit(next)
      const plan = (res.plan as { assignments?: unknown[]; carryForwards?: unknown[]; skippedReason?: string | null })
      setPreview(null)
      setFeedback(plan.skippedReason
        ? `Automation skipped: ${plan.skippedReason}`
        : `Automation completed: assigned ${plan.assignments?.length ?? 0} new task(s), carried forward ${plan.carryForwards?.length ?? 0}.`)
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  async function togglePaused() {
    setBusy(true); setError(""); setFeedback("")
    try {
      await saveAutomationConfigApi({ automationEnabled: !enabled })
      commit(await loadNeonWorkspace())
      setFeedback(!enabled ? "Daily automation resumed." : "Daily automation paused.")
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  return <section className="panel v3-owner-auto-panel" aria-label="Task Assignment and Automation">
    <div className="v2-panel-head">
      <div className="inline-actions">
        <Bot size={18} aria-hidden="true" />
        <div>
          <h2>Task Assignment &amp; Automation</h2>
          <small className="cell-note">
            Status: <strong>{enabled ? "Active" : "Paused"}</strong> · Schedule: {cfg.executionTimeIst ?? "09:00"} IST (Mon–Sat) ·
            Last success: {lastOk ? new Date(lastOk.startedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not run yet"}
            {lastFail && ` · Last failure: ${new Date(lastFail.startedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`}
          </small>
        </div>
      </div>
      <div className="inline-actions" style={{ flexWrap: "wrap" }}>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void runPreview()}><Eye size={14} />Preview Assignment</Button>
        <Button type="button" size="sm" disabled={busy} onClick={() => void runNow()}><RefreshCw size={14} />Run Automation Now</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void togglePaused()}>
          {enabled ? <><Pause size={14} />Pause</> : <><Play size={14} />Resume</>}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setShowHistory(v => !v)}><History size={14} />History ({runs.length})</Button>
      </div>
    </div>

    {feedback && <p role="status" className="feedback success">{feedback}</p>}
    {error && <p role="alert" className="feedback error">{error}</p>}

    <div className="v2-perf-kpis">
      <div className="v2-kpi"><span>Eligible Tasks</span><strong>{metrics.unassignedBacklog + metrics.pending}</strong></div>
      <div className="v2-kpi"><span>Unassigned Backlog</span><strong>{metrics.unassignedBacklog}</strong></div>
      <div className="v2-kpi"><span>Assigned Today</span><strong>{metrics.assignedToday}</strong></div>
      <div className="v2-kpi"><span>Completed Today</span><strong>{metrics.completedToday}</strong></div>
      <div className="v2-kpi"><span>Pending / Carry-Fwd</span><strong>{metrics.pending} / {metrics.carriedForward}</strong></div>
      <div className="v2-kpi"><span>Overdue CB / Urgent</span><strong>{metrics.overdueCallbacks} / {metrics.urgent}</strong></div>
      <div className="v2-kpi"><span>Active / On Leave</span><strong>{metrics.activeStaff} / {metrics.onLeave}</strong></div>
      <div className="v2-kpi v2-kpi-accent"><span>Team Target / Rem.</span><strong>{metrics.totalTarget} / {metrics.remainingCapacity}</strong></div>
    </div>

    <div className="table-scroll">
      <table className="data-table v2-perf-table">
        <thead>
          <tr>
            <th>Staff</th>
            <th>Availability</th>
            <th>Daily Target</th>
            <th>Assigned Today</th>
            <th>Completed Today</th>
            <th>Pending</th>
            <th>Overdue CB</th>
            <th>Remaining</th>
            <th>Completion %</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {staff.map(m => {
            const s = capacityStates.get(m.id)
            const done = s?.completedTodayIds.size ?? 0
            const pct = m.dailyTaskTarget > 0 ? Math.min(100, Math.round((done / m.dailyTaskTarget) * 100)) : 0
            return <tr key={m.id}>
              <td><strong>{m.name}</strong> {!m.automationEnabled && <small className="cell-note">(excluded)</small>}</td>
              <td><span className="v2-chip-static">{m.availabilityStatus.replace("_", " ")}</span></td>
              <td>{m.dailyTaskTarget}</td>
              <td>{s?.assignedTodayCount ?? 0}</td>
              <td>{done}</td>
              <td>{s?.existingActionableIds.size ?? 0}</td>
              <td>{s?.dueCallbackIds.size ?? 0}</td>
              <td>{s?.remainingCapacity ?? 0}</td>
              <td>
                <div className="v2-mini-bar"><div style={{ width: `${pct}%` }} /></div>
                <small className="cell-note">{pct}%</small>
              </td>
              <td>
                <Button type="button" variant="outline" size="sm" onClick={() => onSelectStaff(m.id, m.name)}>View Tasks</Button>
              </td>
            </tr>
          })}
        </tbody>
      </table>
    </div>

    {showHistory && (
      <div className="v3-history-box">
        <h3>Automation Execution History</h3>
        {!runs.length ? <p className="cell-note">No automation runs recorded yet. Click Preview Assignment or Run Automation Now to start.</p> : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Executed (IST)</th><th>Trigger</th><th>By</th><th>Status</th>
                  <th>Evaluated</th><th>Eligible</th><th>New</th><th>Carry-Fwd</th><th>Skipped</th><th>Duration</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(r => <tr key={r.id}>
                  <td>{new Date(r.startedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
                  <td>{r.triggerType}</td>
                  <td>{r.initiatedByLabel}</td>
                  <td><span className="v2-chip-static">{r.status}</span>{r.errorMessage && <small className="cell-note"> {r.errorMessage}</small>}</td>
                  <td>{r.customersEvaluated}</td>
                  <td>{r.eligibleTasks}</td>
                  <td>{r.newTasksGenerated}</td>
                  <td>{r.tasksCarriedForward}</td>
                  <td>{r.tasksSkipped}</td>
                  <td>{r.durationMs !== null ? `${r.durationMs}ms` : "—"}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        )}
      </div>
    )}

    {preview && (
      <Dialog open onOpenChange={open => { if (!open) setPreview(null) }}>
        <DialogContent className="follow-up-drawer" placement="right" showCloseButton={false}>
          <header className="workspace-header">
            <div className="workspace-title">
              <div>
                <DialogTitle>Assignment Preview (Read-only)</DialogTitle>
                <DialogDescription>No records were modified. Review the proposed plan for {preview.plan.runDateIst}.</DialogDescription>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Close preview" onClick={() => setPreview(null)}><X /></Button>
            </div>
          </header>
          <div className="workspace-body v2-config-body">
            <div className="v2-perf-kpis">
              <div className="v2-kpi"><span>Customers Evaluated</span><strong>{preview.customersEvaluated}</strong></div>
              <div className="v2-kpi"><span>Eligible Tasks</span><strong>{preview.plan.eligibleCount}</strong></div>
              <div className="v2-kpi"><span>Proposed New</span><strong>{preview.plan.assignments.length}</strong></div>
              <div className="v2-kpi"><span>Carry-Forward</span><strong>{preview.plan.carryForwards.length}</strong></div>
              <div className="v2-kpi"><span>Backlog</span><strong>{preview.plan.backlog.length}</strong></div>
            </div>
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>Staff</th><th>Target</th><th>Carry-Fwd</th><th>Done Today</th><th>Proposed New</th><th>Remaining</th></tr></thead>
                <tbody>
                  {Object.values(preview.plan.staffBreakdown).map(row => <tr key={row.userId}>
                    <td><strong>{row.name}</strong></td>
                    <td>{row.target}</td>
                    <td>{row.carriedForward}</td>
                    <td>{row.completedToday}</td>
                    <td><strong>{row.assignedNew}</strong></td>
                    <td>{row.remainingCapacity}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            {preview.plan.assignments.length > 0 && (
              <div>
                <h3 style={{ marginBottom: 6 }}>Sample Assignments (first 25)</h3>
                <ul className="v2-audit-list">
                  {preview.plan.assignments.slice(0, 25).map((a, idx) => (
                    <li key={idx}>
                      <span><strong>{a.candidate.customerName}</strong> · <span className={"v2-prio v2-prio-" + a.candidate.priority.toLowerCase()}>{a.candidate.priority}</span> · {a.candidate.reasonSummary}</span>
                      <span className="v2-chip-static">{a.assignedUserName}{a.isTemporaryReassignment ? " (temp)" : ""}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <footer className="workspace-footer">
            <div className="inline-actions">
              <Button type="button" variant="outline" onClick={() => setPreview(null)}>Close</Button>
              <Button type="button" disabled={busy} onClick={() => void runNow()}>Apply &amp; Run Automation Now</Button>
            </div>
          </footer>
        </DialogContent>
      </Dialog>
    )}
  </section>
}
