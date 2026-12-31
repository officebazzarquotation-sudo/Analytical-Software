import { useEffect, useState } from "react"
import { Building2, Moon, RotateCcw, Sun, UserPlus } from "lucide-react"
import { z } from "zod"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, PageHeader, Panel, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { defaultPeriod, fyLabel } from "@/domain/dates"
import { availableYears } from "@/domain/financial/reporting"
import type { Settings } from "@/domain/types"
import { fetchNeonStatus, type NeonStatus } from "@/services/neon"
import {
  createUserAccount, listUsers, updateUserAccount,
  type AuthUser, type UserRole,
} from "@/repositories/neon-repository"

const settingsSchema = z.object({
  companyName: z.string().trim().min(1, "Enter a company display name.").max(60),
  financialYear: z.number().int(),
  amountType: z.enum(["gross", "gst", "net"]),
  dateFormat: z.enum(["DD/MM/YYYY", "DD MMM YYYY", "YYYY-MM-DD"]),
  theme: z.enum(["light", "dark"]),
})

export function SettingsPage() {
  const { state, commit, repository, setPeriod, authMode, authUser } = useDemo()
  const { settings, invoices, mode } = state
  const [draft, setDraft] = useState(settings)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [neon, setNeon] = useState<NeonStatus | null>(null)
  const [neonBusy, setNeonBusy] = useState(false)
  const [neonError, setNeonError] = useState("")
  const [users, setUsers] = useState<AuthUser[]>([])
  const [userError, setUserError] = useState("")
  const [userBusy, setUserBusy] = useState(false)
  const [newUser, setNewUser] = useState<{ name: string; email: string; password: string; role: UserRole }>({
    name: "", email: "", password: "", role: "staff",
  })
  const years = availableYears(invoices, settings.financialYear)
  const changed = Object.entries(draft).some(([key, value]) => settings[key as keyof Settings] !== value)

  useEffect(() => {
    if (authMode !== "neon" || authUser?.role !== "owner") return
    let active = true
    void listUsers().then(list => { if (active) setUsers(list) })
      .catch(problem => { if (active) setUserError(messageOf(problem)) })
    return () => { active = false }
  }, [authMode, authUser?.role])

  async function addUser() {
    setUserError(""); setStatus(""); setUserBusy(true)
    try {
      const created = await createUserAccount(newUser)
      setUsers(current => [...current, created])
      // Immediately reflect new staff account in Follow-up By, filters, and Follow-up Dashboard
      commit({
        ...state,
        staffMembers: [
          ...(state.staffMembers ?? []).filter(m => m.id !== created.id),
          {
            id: created.id,
            name: created.name,
            email: created.email,
            role: created.role,
            active: created.active,
            dailyTaskTarget: 0,
            automationEnabled: false,
            availabilityStatus: "available",
            allocationRecurring: null,
            allocationReactivation: null,
            allocationDevelopment: null,
          },
        ],
      })
      setNewUser({ name: "", email: "", password: "", role: "staff" })
      setStatus(`Account created for ${created.name} (${created.role}). It now appears in Follow-up By.`)
    } catch (problem) { setUserError(messageOf(problem)) }
    finally { setUserBusy(false) }
  }

  async function toggleUserActive(target: AuthUser) {
    setUserError(""); setUserBusy(true)
    try {
      const updated = await updateUserAccount(target.id, { active: !target.active })
      setUsers(current => current.map(item => item.id === updated.id ? updated : item))
      commit({
        ...state,
        staffMembers: (state.staffMembers ?? []).map(m =>
          m.id === updated.id ? { ...m, active: updated.active, role: updated.role } : m,
        ),
      })
    } catch (problem) { setUserError(messageOf(problem)) }
    finally { setUserBusy(false) }
  }

  async function checkNeon() {
    setNeonBusy(true); setNeonError("")
    try { setNeon(await fetchNeonStatus()) }
    catch (problem) { setNeonError(messageOf(problem)) }
    finally { setNeonBusy(false) }
  }

  async function save() {
    setError(""); setStatus("")
    const result = settingsSchema.safeParse(draft)
    if (!result.success) { setError(result.error.issues[0].message); return }
    setBusy(true)
    try {
      const next = await repository.saveSettings(result.data)
      if (settings.financialYear !== next.settings.financialYear) setPeriod(defaultPeriod(next.settings.financialYear))
      commit(next)
      setDraft(next.settings)
      setStatus("Preferences saved.")
    } catch (problem) { setError(messageOf(problem)) }
    finally { setBusy(false) }
  }

  async function reset() {
    setBusy(true); setError(""); setStatus("")
    try {
      const next = await repository.reset()
      setPeriod(defaultPeriod(next.settings.financialYear))
      commit(next)
      setDraft(next.settings)
      setResetOpen(false)
      setStatus("The original demonstration data has been restored.")
    } catch (problem) { setError(messageOf(problem)); setResetOpen(false) }
    finally { setBusy(false) }
  }

  return <>
    <PageHeader title="Settings" description="Manage workspace display preferences." />
    {status && <p role="status" className="feedback success">{status}</p>}
    {error && <p role="alert" className="feedback error">{error}</p>}
    <Panel title="Workspace preferences" description={mode === "live" ? "Preferences apply to this local workspace." : "Preferences apply to this browser."}>
      <form className="settings-form form-grid" onSubmit={e => { e.preventDefault(); void save() }}>
        <Field label="Company display name"><span className="input-with-icon"><Building2 size={16} />
          <input className="control" required value={draft.companyName} maxLength={60} onChange={e => setDraft({ ...draft, companyName: e.target.value })} /></span></Field>
        <div className="form-columns settings-columns">
          <Field label="Financial year preference"><Select value={draft.financialYear} onChange={e => setDraft({ ...draft, financialYear: Number(e.target.value) })}>
            {years.map(year => <option key={year} value={year}>{fyLabel(year)}</option>)}
          </Select></Field>
          <Field label="Default amount type"><Select value={draft.amountType} onChange={e => setDraft({ ...draft, amountType: e.target.value as Settings["amountType"] })}>
            <option value="net">Net</option><option value="gross">Gross</option><option value="gst">GST</option>
          </Select></Field>
          <Field label="Date format"><Select value={draft.dateFormat} onChange={e => setDraft({ ...draft, dateFormat: e.target.value as Settings["dateFormat"] })}>
            <option>DD/MM/YYYY</option><option>DD MMM YYYY</option><option>YYYY-MM-DD</option>
          </Select></Field>
        </div>
        <fieldset className="theme-field">
          <legend>Default theme (for accounts without a personal preference)</legend>
          {(["light", "dark"] as const).map(theme => <label key={theme} className={"theme-option " + (draft.theme === theme ? "selected" : "")}>
            <input type="radio" name="theme" value={theme} checked={draft.theme === theme} onChange={() => setDraft({ ...draft, theme })} />
            {theme === "light" ? <Sun size={17} /> : <Moon size={17} />}{theme === "light" ? "Light" : "Dark"}
          </label>)}
          <small className="cell-note">Use the sun/moon button next to notifications in the top bar to switch your own theme.</small>
        </fieldset>
        <div><Button type="submit" disabled={!changed || busy}>{busy ? "Saving…" : "Save preferences"}</Button></div>
      </form>
    </Panel>
    {authMode === "neon" && authUser?.role === "owner" && <Panel title="User accounts & permissions" description="Owner accounts have full access. Staff accounts have Follow-up Management access only.">
      {userError && <p role="alert" className="feedback error">{userError}</p>}
      <form className="settings-form form-grid" onSubmit={e => { e.preventDefault(); void addUser() }}>
        <div className="form-columns settings-columns">
          <Field label="Name"><input className="control" required maxLength={100} value={newUser.name}
            onChange={e => setNewUser({ ...newUser, name: e.target.value })} /></Field>
          <Field label="Login ID"><input className="control" type="text" required value={newUser.email}
            placeholder="e.g. Divya or email" onChange={e => setNewUser({ ...newUser, email: e.target.value })} autoComplete="off" /></Field>
          <Field label="Temporary password"><input className="control" type="password" required minLength={8} value={newUser.password}
            onChange={e => setNewUser({ ...newUser, password: e.target.value })} autoComplete="new-password" /></Field>
          <Field label="Role"><Select value={newUser.role} onChange={e => setNewUser({ ...newUser, role: e.target.value as UserRole })}>
            <option value="staff">Staff (Follow-ups only)</option>
            <option value="owner">Owner (Full access)</option>
          </Select></Field>
        </div>
        <div><Button type="submit" disabled={userBusy}><UserPlus size={16} /> Create account</Button></div>
      </form>
      {users.length > 0 && <div className="table-scroll" style={{ marginTop: 16 }}>
        <table className="data-table">
          <thead><tr><th>Name</th><th>Login ID</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{users.map(u => <tr key={u.id}>
            <td>{u.name}</td><td>{u.email}</td><td>{u.role === "owner" ? "Owner" : "Staff"}</td>
            <td>{u.active ? "Active" : "Disabled"}</td>
            <td><Button variant="outline" size="sm" disabled={userBusy} onClick={() => void toggleUserActive(u)}>
              {u.active ? "Disable" : "Enable"}
            </Button></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </Panel>}
    <Panel title="Neon cloud services" description="Verify server-side connectivity for Postgres, Auth, Functions, AI Gateway and Realtime without exposing credentials.">
      <div className="reset-row">
        <p>{neon?.services
          ? `Branch: ${neon.branch ?? "unknown"} (${neon.branchId ?? "—"})`
          : "Run a read-only health check against the configured Neon branch."}</p>
        <Button type="button" variant="outline" disabled={neonBusy} onClick={() => void checkNeon()}>
          {neonBusy ? "Checking…" : "Check Neon services"}
        </Button>
      </div>
      {neonError && <p role="alert" className="feedback error">{neonError}</p>}
      {neon?.mode === "demo" && <p className="cell-note">Neon checks are disabled in isolated demo-only mode.</p>}
      {neon?.services && <dl className="invoice-fields">
        {([
          ["Postgres", neon.services.postgres],
          ["Neon Auth", neon.services.auth],
          ["Functions", neon.services.functions],
          ["AI Gateway", neon.services.aiGateway],
          ["Realtime", neon.services.realtime],
        ] as const).map(([label, check]) => <div key={label}>
          <dt>{label}</dt>
          <dd>{check.ok ? "Connected" : check.configured ? "Attention" : "Not configured"} — {check.detail}</dd>
        </div>)}
      </dl>}
    </Panel>
    {mode !== "live" && <Panel title="Reset demonstration data" description="Restore the original fictional records and default preferences.">
      <div className="reset-row">
        <p>This clears saved follow-up conversations, simulated imports and notification changes.</p>
        <Dialog open={resetOpen} onOpenChange={setResetOpen}>
          <DialogTrigger asChild><Button variant="outline" className="danger-outline"><RotateCcw /> Reset demo data</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Reset demo data?</DialogTitle><DialogDescription>This will replace this browser’s saved demonstration data with the original fictional sample.</DialogDescription></DialogHeader>
            <DialogFooter><DialogClose asChild><Button variant="outline" disabled={busy}>Cancel</Button></DialogClose>
              <Button variant="destructive" disabled={busy} onClick={() => void reset()}>{busy ? "Resetting…" : "Reset demonstration data"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </Panel>}
  </>
}
