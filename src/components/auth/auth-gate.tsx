import { useId, useState } from "react"
import { Eye, EyeOff, Lock, User } from "lucide-react"
import { loginWithPassword, setupOwner, type AuthUser } from "@/repositories/neon-repository"

export function AuthGate({ needsSetup, onAuthenticated }: {
  needsSetup: boolean
  onAuthenticated: (user: AuthUser) => void
}) {
  const [name, setName] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [helpText, setHelpText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const nameId = useId()
  const usernameId = useId()
  const passwordId = useId()

  async function submit() {
    setError("")
    setHelpText("")
    setBusy(true)
    try {
      const user = needsSetup
        ? await setupOwner({ name, email: username, password })
        : await loginWithPassword({ email: username, password })
      onAuthenticated(user)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Authentication failed.")
    } finally {
      setBusy(false)
    }
  }

  return <main className="auth-screen">
    <section className="auth-card" aria-label={needsSetup ? "Create Owner account" : "Login"}>
      <header className="auth-header">
        <h1 className="auth-title">{needsSetup ? "Setup Owner" : "Login"}</h1>
        <p className="auth-subtitle">
          {needsSetup ? "Create the first workspace Owner account" : "Sign in to your account"}
        </p>
      </header>

      {error && <p role="alert" className="auth-message auth-error">{error}</p>}
      {helpText && <p role="status" className="auth-message auth-info">{helpText}</p>}

      <form className="auth-form" onSubmit={event => { event.preventDefault(); void submit() }}>
        {needsSetup && <div className="auth-field">
          <label className="sr-only" htmlFor={nameId}>Full name</label>
          <User className="auth-field-icon" size={17} strokeWidth={1.8} aria-hidden="true" />
          <input
            id={nameId}
            className="auth-input"
            type="text"
            placeholder="Full name"
            required
            maxLength={100}
            value={name}
            onChange={event => setName(event.target.value)}
            autoComplete="name"
          />
        </div>}

        <div className="auth-field">
          <label className="sr-only" htmlFor={usernameId}>Username</label>
          <User className="auth-field-icon" size={17} strokeWidth={1.8} aria-hidden="true" />
          <input
            id={usernameId}
            className="auth-input"
            type="text"
            placeholder="Username"
            required
            value={username}
            onChange={event => setUsername(event.target.value)}
            autoComplete="username"
          />
        </div>

        <div className="auth-field">
          <label className="sr-only" htmlFor={passwordId}>Password</label>
          <Lock className="auth-field-icon" size={17} strokeWidth={1.8} aria-hidden="true" />
          <input
            id={passwordId}
            className="auth-input auth-input-password"
            type={showPassword ? "text" : "password"}
            placeholder="Password"
            required
            minLength={needsSetup ? 8 : 1}
            value={password}
            onChange={event => setPassword(event.target.value)}
            autoComplete={needsSetup ? "new-password" : "current-password"}
          />
          <button
            type="button"
            className="auth-eye"
            aria-label={showPassword ? "Hide password" : "Show password"}
            onClick={() => setShowPassword(value => !value)}
          >
            {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>
        </div>

        {!needsSetup && <div className="auth-forgot-row">
          <button
            type="button"
            className="auth-link"
            onClick={() => {
              setError("")
              setHelpText("Contact the workspace Owner to reset your password.")
            }}
          >
            Forgot password?
          </button>
        </div>}

        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? "Please wait…" : needsSetup ? "Create Owner" : "Login"}
        </button>

        {!needsSetup && <p className="auth-footer">
          Don’t have an account?{" "}
          <button
            type="button"
            className="auth-link"
            onClick={() => {
              setError("")
              setHelpText("Accounts are created by the workspace Owner in Settings → User Management.")
            }}
          >
            Contact Owner
          </button>
        </p>}
      </form>
    </section>
  </main>
}
