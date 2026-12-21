import type { Customer, DemoState, FollowUpEvent, Invoice, Settings } from "../domain/types"
import type { InvoiceItem, PurchasingNature } from "../domain/products/types"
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

type BootstrapPayload = Omit<SyncedState, "invoices" | "invoiceItems"> & {
  invoiceCount: number
  itemCount: number
  invoiceChunkSize: number
  itemChunkSize: number
}

const unavailable = async (): Promise<never> => {
  throw new Error("Excel imports are managed locally by uploading the workbook to update the Neon database.")
}

let cachedState: SyncedState | null = null

async function readJson<T>(response: Response): Promise<T> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("The server returned an unexpected response.")
  }
  const data = await response.json() as T & { error?: string }
  if (!response.ok) throw new Error(data.error ?? "Request failed.")
  return data
}

async function workspaceCall<T = unknown>(action: string, args: unknown[], workbook = false): Promise<T> {
  const response = await fetch("/__ob/api/workspace" + (workbook ? "/workbook" : ""), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
    cache: "no-store",
    credentials: "same-origin",
  })
  return readJson<T>(response)
}

function checkState(value: unknown): SyncedState {
  const state = value as SyncedState
  if (!state || state.mode !== "live" || !Array.isArray(state.customers) || !Array.isArray(state.invoices)) {
    throw new Error("The Neon workspace data is incomplete.")
  }
  cachedState = state
  return state
}

async function fetchInBatches<T>(total: number, size: number, loader: (offset: number, limit: number) => Promise<T[]>): Promise<T[]> {
  if (total <= 0) return []
  const offsets: number[] = []
  for (let offset = 0; offset < total; offset += size) offsets.push(offset)
  const results: T[][] = new Array(offsets.length)
  const concurrency = 4
  let next = 0
  async function worker() {
    while (next < offsets.length) {
      const index = next++
      results[index] = await loader(offsets[index], size)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, offsets.length) }, () => worker()))
  return results.flat()
}

async function loadChunked(): Promise<SyncedState> {
  const bootstrap = await workspaceCall<BootstrapPayload>("loadBootstrap", [])
  const { invoiceCount, itemCount, invoiceChunkSize, itemChunkSize, ...rest } = bootstrap
  const [invoices, invoiceItems] = await Promise.all([
    fetchInBatches<Invoice>(invoiceCount, invoiceChunkSize || 10_000, async (offset, limit) => {
      const res = await workspaceCall<{ invoices: Invoice[] }>("loadInvoicesChunk", [offset, limit])
      return res.invoices
    }),
    fetchInBatches<InvoiceItem>(itemCount, itemChunkSize || 15_000, async (offset, limit) => {
      const res = await workspaceCall<{ invoiceItems: InvoiceItem[] }>("loadItemsChunk", [offset, limit])
      return res.invoiceItems
    }),
  ])
  return checkState({ ...rest, invoices, invoiceItems })
}

function applyPatch(updater: (current: SyncedState) => SyncedState): Promise<SyncedState> {
  if (!cachedState) return loadChunked()
  const next = updater(cachedState)
  cachedState = next
  return Promise.resolve(next)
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
      return workspaceCall("openWorkbook", [base64], true)
    },
    previewWorkbook: (...args) => workspaceCall("previewWorkbook", args, true),
    confirmWorkbook: async (...args) => {
      await workspaceCall("confirmWorkbook", args, true)
      return loadChunked()
    },
    closeWorkbook: async token => { await workspaceCall("closeWorkbook", [token], true) },
  },
  load: loadChunked,
  previewImportDeletion: id => workspaceCall("previewImportDeletion", [id]),
  confirmImportDeletion: async (...args) => {
    await workspaceCall("confirmImportDeletion", args)
    return loadChunked()
  },
  saveFollowUp: async (...args) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; customerId: string; followUps: FollowUpEvent[]; customer?: Customer } }>("saveFollowUp", args)
    const { syncRevision, customerId, followUps, customer } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      customers: customer ? current.customers.map(c => c.id === customer.id ? customer : c) : current.customers,
      followUps: [...current.followUps.filter(ev => ev.customerId !== customerId), ...followUps],
    }))
  },
  saveCustomerMobiles: async (...args) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; customer: Customer } }>("saveCustomerMobiles", args)
    const { syncRevision, customer } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      customers: current.customers.map(c => c.id === customer.id ? customer : c),
    }))
  },
  saveProduct: async (...args) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; productId: string; categoryId: string; nature: PurchasingNature } }>("saveProduct", args)
    const { syncRevision, productId, categoryId, nature } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      products: current.products.map(p => p.id === productId ? { ...p, categoryId, nature } : p),
    }))
  },
  saveSettings: async (...args) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; settings: Settings } }>("saveSettings", args)
    const { syncRevision, settings } = res.patch
    return applyPatch(current => ({ ...current, syncRevision, settings }))
  },
  markNotificationsRead: async (...args) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; readNotifications: string[] } }>("markNotificationsRead", args)
    const { syncRevision, readNotifications } = res.patch
    return applyPatch(current => ({ ...current, syncRevision, readNotifications }))
  },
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
  cachedState = null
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
