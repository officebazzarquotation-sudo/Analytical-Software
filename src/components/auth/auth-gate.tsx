import { useState } from "react"
import { BarChart3, LockKeyhole } from "lucide-react"
import { Field } from "@/components/common"
import { Button } from "@/components/ui/button"
import { loginWithPassword, setupOwner, type AuthUser } from "@/repositories/neon-repository"

export function AuthGate({ needsSetup, onAuthenticated }: {
  needsSetup: boolean
  onAuthenticated: (user: AuthUser) => void
}) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit() {
    setError("")
    setBusy(true)
    try {
      const user = needsSetup
        ? await setupOwner({ name, email, password })
        : await loginWithPassword({ email, password })
      onAuthenticated(user)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Authentication failed.")
    } finally {
      setBusy(false)
    }
  }

  return <main className="startup">
    <section className="panel" style={{ width: "min(420px, 92vw)", textAlign: "left" }} aria-label={needsSetup ? "Create Owner account" : "Sign in"}>
      <div className="inline-actions" style={{ marginBottom: 12 }}>
        <span className="brand-icon"><BarChart3 size={20} strokeWidth={2.4} /></span>
        <div>
          <h1 style={{ margin: 0, fontSize: "1.2rem" }}>OB Analytical Software</h1>
          <p className="cell-note" style={{ margin: 0 }}>Neon PostgreSQL Cloud Workspace</p>
        </div>
      </div>
      <p style={{ marginTop: 8, marginBottom: 16 }}>
        {needsSetup
          ? "Create the first Owner account to enable role-based access for this workspace."
          : "Sign in with your Owner or Staff account."}
      </p>
      {error && <p role="alert" className="feedback error">{error}</p>}
      <form className="form-grid" onSubmit={event => { event.preventDefault(); void submit() }}>
        {needsSetup && <Field label="Full name">
          <input className="control" required maxLength={100} value={name} onChange={event => setName(event.target.value)} autoComplete="name" />
        </Field>}
        <Field label="Login ID">
          <input className="control" type="text" required value={email} placeholder="Owner or Staff"
            onChange={event => setEmail(event.target.value)} autoComplete="username" />
        </Field>
        <Field label="Password">
          <input className="control" type="password" required minLength={needsSetup ? 8 : 1} value={password}
            onChange={event => setPassword(event.target.value)} autoComplete={needsSetup ? "new-password" : "current-password"} />
        </Field>
        <Button type="submit" disabled={busy}>
          <LockKeyhole size={16} aria-hidden="true" />
          {busy ? "Please wait…" : needsSetup ? "Create Owner account" : "Sign in"}
        </Button>
      </form>
    </section>
  </main>
}
