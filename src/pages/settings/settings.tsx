import { useState } from "react"
import { Building2, Moon, RotateCcw, Sun } from "lucide-react"
import { z } from "zod"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field, PageHeader, Panel, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { defaultPeriod, fyLabel } from "@/domain/dates"
import { availableYears } from "@/domain/financial/reporting"
import type { Settings } from "@/domain/types"

const settingsSchema = z.object({
  companyName: z.string().trim().min(1, "Enter a company display name.").max(60),
  financialYear: z.number().int(),
  amountType: z.enum(["gross", "gst", "net"]),
  dateFormat: z.enum(["DD/MM/YYYY", "DD MMM YYYY", "YYYY-MM-DD"]),
  theme: z.enum(["light", "dark"]),
})

export function SettingsPage() {
  const { state: { settings, invoices, mode }, commit, repository, setPeriod } = useDemo()
  const [draft, setDraft] = useState(settings)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const years = availableYears(invoices, settings.financialYear)
  const changed = Object.entries(draft).some(([key, value]) => settings[key as keyof Settings] !== value)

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
          <legend>Theme preference</legend>
          {(["light", "dark"] as const).map(theme => <label key={theme} className={"theme-option " + (draft.theme === theme ? "selected" : "")}>
            <input type="radio" name="theme" value={theme} checked={draft.theme === theme} onChange={() => setDraft({ ...draft, theme })} />
            {theme === "light" ? <Sun size={17} /> : <Moon size={17} />}{theme === "light" ? "Light" : "Dark"}
          </label>)}
        </fieldset>
        <div><Button type="submit" disabled={!changed || busy}>{busy ? "Saving…" : "Save preferences"}</Button></div>
      </form>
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
