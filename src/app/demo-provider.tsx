import { createContext, useContext, useEffect, useMemo, useState } from "react"
import type { ReactNode } from "react"
import { businessToday, defaultPeriod, formatDate } from "@/domain/dates"
import type { Period } from "@/domain/dates"
import type { DemoState } from "@/domain/types"
import type { DemoRepository } from "@/repositories/demo-repository"
import { createLocalRepository, STORAGE_KEY } from "@/repositories/mock/local-repository"
import { customerOverview } from "@/services/selectors"
import type { CustomerOverview } from "@/services/selectors"
import { Button } from "@/components/ui/button"
import { openWorkspace } from "@/repositories/local-workspace"

const demoRepository = createLocalRepository({
  getItem: key => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
})

interface DemoContextValue {
  state: DemoState
  overview: CustomerOverview[]
  repository: DemoRepository
  commit: (state: DemoState) => void
  period: Period
  setPeriod: (period: Period) => void
  today: string
  date: (value: string | null) => string
}

const DemoContext = createContext<DemoContextValue | null>(null)

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again."
}

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DemoState>()
  const [repository, setRepository] = useState(demoRepository)
  const [period, setPeriod] = useState<Period>()
  const [error, setError] = useState("")
  const [recovering, setRecovering] = useState(false)
  const [today, setToday] = useState(businessToday)
  const overview = useMemo(() => state ? customerOverview(state, today) : [], [state, today])

  useEffect(() => {
    const refreshDate = () => setToday(businessToday())
    const timer = window.setInterval(refreshDate, 30_000)
    window.addEventListener("focus", refreshDate)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("focus", refreshDate)
    }
  }, [])

  function load(next: DemoState) {
    setState(next)
    setPeriod(current => current ?? defaultPeriod(next.settings.financialYear))
    setError("")
  }

  useEffect(() => {
    let active = true
    function refresh() {
      void openWorkspace(demoRepository).then(result => {
        if (active) { setRepository(result.repository); load(result.state) }
      }).catch(problem => {
        if (active) setError(messageOf(problem))
      })
    }
    function onStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY || event.key === null) refresh()
    }
    refresh()
    window.addEventListener("storage", onStorage)
    return () => {
      active = false
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle("dark", state?.settings.theme === "dark")
    document.documentElement.style.colorScheme = state?.settings.theme ?? "light"
  }, [state?.settings.theme])

  async function recover(reset: boolean) {
    setRecovering(true)
    try {
      if (reset) load(await demoRepository.reset())
      else { const result = await openWorkspace(demoRepository); setRepository(result.repository); load(result.state) }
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

  if (!state || !period) return <main className="startup" role="status">Loading workspace…</main>

  return <DemoContext.Provider value={{
    state, overview, repository, commit: setState, period, setPeriod, today,
    date: value => formatDate(value, state.settings.dateFormat),
  }}>{children}</DemoContext.Provider>
}

export function useDemo() {
  const value = useContext(DemoContext)
  if (!value) throw new Error("DemoProvider is required.")
  return value
}
