import type { DemoState } from "../domain/types"
import type { DemoRepository } from "./demo-repository"

export type UserRole = "owner" | "staff"

export interface AuthUser {
  id: string
  name: string
  email: string
  role: UserRole
  active: boolean
  created_at?: string
}

export interface AuthStateResponse {
  mode: "neon" | "demo"
  needsSetup?: boolean
  user?: AuthUser | null
  syncRevision?: string
}

export type SyncedState = DemoState & { syncRevision?: string }

const unavailable = async (): Promise<never> => {
  throw new Error("This action is not available in the Neon cloud workspace.")
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("The server returned an unexpected response.")
  }
  const data = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? "Request failed.")
  return data
}

async function workspaceCall(action: string, args: unknown[], workbook = false) {
  const response = await fetch("/__ob/api/workspace" + (workbook ? "/workbook" : ""), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
    cache: "no-store",
    credentials: "same-origin",
  })
  return readJson<unknown>(response)
}

function checkState(value: unknown): SyncedState {
  const state = value as SyncedState
  if (!state || state.mode !== "live" || !Array.isArray(state.customers) || !Array.isArray(state.invoices)) {
    throw new Error("The Neon workspace data is incomplete.")
  }
  return state
}

export const neonRepository: DemoRepository = {
  workbook: {
    async openWorkbook(file) {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error("The selected file could not be read."))
        reader.onload = () => resolve(String(reader.result).split(",")[1])
        reader.readAsDataURL(file)
      })
      return workspaceCall("openWorkbook", [base64], true) as ReturnType<NonNullable<DemoRepository["workbook"]>["openWorkbook"]>
    },
    previewWorkbook: (...args) => workspaceCall("previewWorkbook", args, true) as ReturnType<NonNullable<DemoRepository["workbook"]>["previewWorkbook"]>,
    confirmWorkbook: async (...args) => checkState(await workspaceCall("confirmWorkbook", args, true)),
    closeWorkbook: async token => { await workspaceCall("closeWorkbook", [token], true) },
  },
  load: async () => checkState(await workspaceCall("load", [])),
  previewImportDeletion: id => workspaceCall("previewImportDeletion", [id]) as ReturnType<NonNullable<DemoRepository["previewImportDeletion"]>>,
  confirmImportDeletion: async (...args) => checkState(await workspaceCall("confirmImportDeletion", args)),
  saveFollowUp: async (...args) => checkState(await workspaceCall("saveFollowUp", args)),
  saveCustomerMobiles: async (...args) => checkState(await workspaceCall("saveCustomerMobiles", args)),
  saveProduct: async (...args) => checkState(await workspaceCall("saveProduct", args)),
  saveSettings: async (...args) => checkState(await workspaceCall("saveSettings", args)),
  markNotificationsRead: async (...args) => checkState(await workspaceCall("markNotificationsRead", args)),
  previewImport: unavailable,
  confirmImport: unavailable,
  reset: unavailable,
}

export async function fetchAuthState(): Promise<AuthStateResponse> {
  try {
    const response = await fetch("/__ob/api/auth/me", { cache: "no-store", credentials: "same-origin" })
    if ([404, 405].includes(response.status)) return { mode: "demo" }
    return await readJson<AuthStateResponse>(response)
  } catch {
    return { mode: "demo" }
  }
}

export async function setupOwner(payload: { name: string; email: string; password: string }): Promise<AuthUser> {
  const response = await fetch("/__ob/api/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "same-origin",
  })
  return (await readJson<{ user: AuthUser }>(response)).user
}

export async function loginWithPassword(payload: { email: string; password: string }): Promise<AuthUser> {
  const response = await fetch("/__ob/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "same-origin",
  })
  return (await readJson<{ user: AuthUser }>(response)).user
}

export async function logoutSession(): Promise<void> {
  await fetch("/__ob/api/auth/logout", { method: "POST", credentials: "same-origin" })
}

export async function fetchSyncRevision(): Promise<{ revision: string; updatedAt: string }> {
  const response = await fetch("/__ob/api/sync", { cache: "no-store", credentials: "same-origin" })
  return readJson<{ revision: string; updatedAt: string }>(response)
}

export async function listUsers(): Promise<AuthUser[]> {
  const response = await fetch("/__ob/api/users", { cache: "no-store", credentials: "same-origin" })
  return (await readJson<{ users: AuthUser[] }>(response)).users
}

export async function createUserAccount(payload: { name: string; email: string; password: string; role: UserRole }): Promise<AuthUser> {
  const response = await fetch("/__ob/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "same-origin",
  })
  return (await readJson<{ user: AuthUser }>(response)).user
}

export async function updateUserAccount(id: string, patch: { active?: boolean; role?: UserRole; password?: string }): Promise<AuthUser> {
  const response = await fetch("/__ob/api/users/" + encodeURIComponent(id), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
    credentials: "same-origin",
  })
  return (await readJson<{ user: AuthUser }>(response)).user
}
