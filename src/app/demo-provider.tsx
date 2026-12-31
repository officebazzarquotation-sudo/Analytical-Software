import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { BarChart3 } from "lucide-react"
import { businessToday, defaultPeriod, formatDate } from "@/domain/dates"
import type { Period } from "@/domain/dates"
import type { DemoState } from "@/domain/types"
import type { DemoRepository } from "@/repositories/demo-repository"
import { createLocalRepository, STORAGE_KEY } from "@/repositories/mock/local-repository"
import { customerOverview } from "@/services/selectors"
import type { CustomerOverview } from "@/services/selectors"
import { Button } from "@/components/ui/button"
import { openWorkspace } from "@/repositories/local-workspace"
import {
  fetchAuthState, fetchSyncRevision, loadNeonWorkspace, logoutSession,
  neonRepository, saveUserTheme, setNeonCacheContext,
  type AuthUser, type LoadProgress, type SyncedState,
} from "@/repositories/neon-repository"
import { AuthGate } from "@/components/auth/auth-gate"

const demoRepository = createLocalRepository({
  getItem: key => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
})

export type WorkspaceMode = "demo" | "local" | "neon"
export type ThemeMode = "light" | "dark"

function themeStorageKey(userId: string | null | undefined) {
  return `ob-theme:${userId || "local"}`
}

function readStoredTheme(userId: string | null | undefined): ThemeMode | undefined {
  try {
    const raw = window.localStorage.getItem(themeStorageKey(userId))
    return raw === "light" || raw === "dark" ? raw : undefined
  } catch {
    return undefined
  }
}

function writeStoredTheme(userId: string | null | undefined, theme: ThemeMode) {
  try {
    window.localStorage.setItem(themeStorageKey(userId), theme)
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

interface DemoContextValue {
  state: DemoState
  overview: CustomerOverview[]
  repository: DemoRepository
  commit: (state: DemoState) => void
  period: Period
  setPeriod: (period: Period) => void
  today: string
  date: (value: string | null) => string
  authMode: WorkspaceMode
  authUser: AuthUser | null
  theme: ThemeMode
  toggleTheme: () => Promise<void>
  signOut: () => Promise<void>
}

const DemoContext = createContext<DemoContextValue | null>(null)

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again."
}

function LoadingScreen({ progress }: { progress: LoadProgress }) {
  return <main className="startup startup-screen" role="status" aria-live="polite">
    <section className="startup-card">
      <div className="startup-brand">
        <span className="brand-icon"><BarChart3 size={20} strokeWidth={2.4} /></span>
        <div>
          <strong>OB Analytical Software</strong>
          <small>{progress.label}</small>
        </div>
      </div>
      <div className="startup-progress" aria-hidden="true">
        <div style={{ width: `${Math.max(8, progress.percent)}%` }} />
      </div>
    </section>
  </main>
}

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DemoState>()
  const [repository, setRepository] = useState(demoRepository)
  const [authMode, setAuthMode] = useState<WorkspaceMode>("demo")
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [authPending, setAuthPending] = useState(true)
  const [progress, setProgress] = useState<LoadProgress>({ label: "Loading workspace…", percent: 12 })
  const [period, setPeriod] = useState<Period>()
  const [error, setError] = useState("")
  const [recovering, setRecovering] = useState(false)
  const [today, setToday] = useState(businessToday)
  const [userTheme, setUserTheme] = useState<ThemeMode | undefined>(undefined)
  const syncRevisionRef = useRef<string | undefined>(undefined)
  const authModeRef = useRef<WorkspaceMode>("demo")
  authModeRef.current = authMode
  const overview = useMemo(() => state ? customerOverview(state, today) : [], [state, today])

  const commit = useCallback((next: DemoState) => {
    const rev = (next as SyncedState).syncRevision
    if (rev) syncRevisionRef.current = rev
    setState(next)
  }, [])

  const applyLoaded = useCallback((next: DemoState) => {
    commit(next)
    setPeriod(current => current ?? defaultPeriod(next.settings.financialYear))
    setError("")
  }, [commit])

  useEffect(() => {
    const refreshDate = () => setToday(businessToday())
    const timer = window.setInterval(refreshDate, 30_000)
    window.addEventListener("focus", refreshDate)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("focus", refreshDate)
    }
  }, [])

  const bootstrap = useCallback(async () => {
    setError("")
    setProgress({ label: "Checking session…", percent: 8 })
    const auth = await fetchAuthState()
    if (auth.mode === "neon") {
      setAuthMode("neon")
      setNeedsSetup(Boolean(auth.needsSetup))
      if (!auth.user) {
        setNeonCacheContext(null)
        setAuthUser(null)
        setState(undefined)
        setAuthPending(false)
        return
      }
      setNeonCacheContext(auth.user)
      setAuthUser(auth.user)
      setUserTheme(auth.user.theme ?? readStoredTheme(auth.user.id))
      if (auth.user.theme) writeStoredTheme(auth.user.id, auth.user.theme)
      setRepository(neonRepository)
      setAuthPending(false)
      const loaded = await loadNeonWorkspace(auth.syncRevision, setProgress)
      applyLoaded(loaded)
      return
    }
    setNeonCacheContext(null)
    setAuthUser(null)
    setNeedsSetup(false)
    const result = await openWorkspace(demoRepository)
    setAuthMode(result.state.mode === "live" ? "local" : "demo")
    setRepository(result.repository)
    applyLoaded(result.state)
    setAuthPending(false)
  }, [applyLoaded])

  useEffect(() => {
    let active = true
    void bootstrap().catch(problem => {
      if (active) { setAuthPending(false); setError(messageOf(problem)) }
    })
    function onStorage(event: StorageEvent) {
      if (authModeRef.current !== "neon" && (event.key === STORAGE_KEY || event.key === null)) {
        void bootstrap().catch(problem => { if (active) setError(messageOf(problem)) })
      }
    }
    window.addEventListener("storage", onStorage)
    return () => {
      active = false
      window.removeEventListener("storage", onStorage)
    }
  }, [bootstrap])

  // Lightweight multi-device sync for Neon Cloud mode: checks sync_state.revision
  // and reloads only when another device has committed a change.
  useEffect(() => {
    if (authMode !== "neon" || !authUser) return
    let active = true
    async function checkSync() {
      if (document.visibilityState === "hidden") return
      try {
        const { revision } = await fetchSyncRevision()
        if (!active) return
        if (syncRevisionRef.current && revision !== syncRevisionRef.current) {
          const next = await loadNeonWorkspace(revision)
          if (active) applyLoaded(next)
        }
      } catch {
        // Ignore transient offline errors during background sync check.
      }
    }
    const timer = window.setInterval(() => void checkSync(), 15_000)
    const onFocus = () => void checkSync()
    window.addEventListener("focus", onFocus)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener("focus", onFocus)
    }
  }, [authMode, authUser, applyLoaded])

  const activeTheme: ThemeMode = userTheme ?? authUser?.theme ?? readStoredTheme(authUser?.id) ?? state?.settings.theme ?? "dark"

  useEffect(() => {
    document.documentElement.classList.toggle("dark", activeTheme === "dark")
    document.documentElement.style.colorScheme = activeTheme
  }, [activeTheme])

  const toggleTheme = useCallback(async () => {
    const previous = activeTheme
    const next: ThemeMode = previous === "dark" ? "light" : "dark"
    setUserTheme(next)
    writeStoredTheme(authUser?.id, next)
    if (authMode === "neon" && authUser) {
      setAuthUser(current => current ? { ...current, theme: next } : current)
      try {
        const saved = await saveUserTheme(next)
        setUserTheme(saved)
        writeStoredTheme(authUser.id, saved)
        setAuthUser(current => current ? { ...current, theme: saved } : current)
      } catch {
        setUserTheme(previous)
        writeStoredTheme(authUser.id, previous)
        setAuthUser(current => current ? { ...current, theme: previous } : current)
      }
    }
  }, [activeTheme, authMode, authUser])

  async function onAuthenticated(user: AuthUser) {
    setNeonCacheContext(user)
    setAuthUser(user)
    setUserTheme(user.theme ?? readStoredTheme(user.id))
    if (user.theme) writeStoredTheme(user.id, user.theme)
    setNeedsSetup(false)
    setRepository(neonRepository)
    setError("")
    setProgress({ label: "Loading workspace…", percent: 10 })
    try {
      const { revision } = await fetchSyncRevision().catch(() => ({ revision: undefined }))
      applyLoaded(await loadNeonWorkspace(revision, setProgress))
    } catch (problem) {
      setError(messageOf(problem))
    }
  }

  async function signOut() {
    await logoutSession()
    syncRevisionRef.current = undefined
    setAuthUser(null)
    setUserTheme(undefined)
    setState(undefined)
    setPeriod(undefined)
  }

  async function recover(reset: boolean) {
    setRecovering(true)
    try {
      if (reset) applyLoaded(await demoRepository.reset())
      else await bootstrap()
    } catch (problem) {
      setError(messageOf(problem))
    } finally {
      setRecovering(false)
    }
  }

  if (error) return <main className="startup">
    <h1>Open the workspace</h1><p role="alert">{error}</p>
    <div className="inline-actions">
      <Button onClick={() => void recover(false)} disabled={recovering}>Try again</Button>
      {error.includes("Reset the demo") && <Button variant="outline" onClick={() => {
        if (window.confirm("Replace the saved demonstration data with the original sample data?")) void recover(true)
      }} disabled={recovering}>Restore sample data</Button>}
    </div>
  </main>

  if (authPending) return <LoadingScreen progress={progress} />

  if (authMode === "neon" && !authUser) {
    return <AuthGate needsSetup={needsSetup} onAuthenticated={user => void onAuthenticated(user)} />
  }

  if (!state || !period) return <LoadingScreen progress={progress} />

  return <DemoContext.Provider value={{
    state, overview, repository, commit, period, setPeriod, today,
    date: value => formatDate(value, state.settings.dateFormat),
    authMode, authUser, theme: activeTheme, toggleTheme, signOut,
  }}>{children}</DemoContext.Provider>
}

export function useDemo() {
  const value = useContext(DemoContext)
  if (!value) throw new Error("DemoProvider is required.")
  return value
}
