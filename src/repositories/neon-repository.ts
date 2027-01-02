import type {
  Customer, CustomerFollowUpMeta, DemoState, FollowUpAuditEntry, FollowUpEvent,
  FollowUpV2Config, Invoice, Settings,
} from "../domain/types"
import type { InvoiceItem, PurchasingNature } from "../domain/products/types"
import type { DemoRepository } from "./demo-repository"
import { clearCachedSnapshot, readCachedSnapshot, writeCachedSnapshot } from "./neon-cache"

export type UserRole = "owner" | "staff"

export interface AuthUser {
  id: string
  name: string
  email: string
  role: UserRole
  active: boolean
  theme?: "light" | "dark"
  created_at?: string
}

export interface AuthStateResponse {
  mode: "neon" | "demo"
  needsSetup?: boolean
  user?: AuthUser | null
  syncRevision?: string
}

export type SyncedState = DemoState & { syncRevision?: string }

export interface LoadProgress {
  label: string
  percent: number
}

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
let activeCacheKey = ""

export function setNeonCacheContext(user: AuthUser | null) {
  activeCacheKey = user ? `${user.id}:${user.role}` : ""
}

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
  if (activeCacheKey && state.syncRevision) {
    void writeCachedSnapshot(activeCacheKey, state.syncRevision, state)
  }
  return state
}

async function fetchInBatches<T>(
  total: number,
  size: number,
  loader: (offset: number, limit: number) => Promise<T[]>,
  onDone?: () => void,
): Promise<T[]> {
  if (total <= 0) return []
  const offsets: number[] = []
  for (let offset = 0; offset < total; offset += size) offsets.push(offset)
  const results: T[][] = new Array(offsets.length)
  const concurrency = 6
  let next = 0
  async function worker() {
    while (next < offsets.length) {
      const index = next++
      results[index] = await loader(offsets[index], size)
      onDone?.()
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, offsets.length) }, () => worker()))
  return results.flat()
}

export async function loadNeonWorkspace(
  expectedRevision?: string,
  onProgress?: (progress: LoadProgress) => void,
): Promise<SyncedState> {
  if (activeCacheKey && expectedRevision) {
    const local = await readCachedSnapshot(activeCacheKey, expectedRevision)
    if (local) {
      cachedState = local
      onProgress?.({ label: "Opening cached workspace…", percent: 100 })
      return local
    }
  }

  onProgress?.({ label: "Loading customers & settings…", percent: 10 })
  const bootstrap = await workspaceCall<BootstrapPayload>("loadBootstrap", [])
  const { invoiceCount, itemCount, invoiceChunkSize, itemChunkSize, ...rest } = bootstrap
  const invSize = invoiceChunkSize || 10_000
  const itemSize = itemChunkSize || 15_000
  const totalChunks = Math.ceil(invoiceCount / invSize) + Math.ceil(itemCount / itemSize)
  let doneChunks = 0
  const tick = () => {
    doneChunks += 1
    const pct = totalChunks ? Math.min(95, 12 + Math.round((doneChunks / totalChunks) * 83)) : 95
    onProgress?.({ label: `Syncing records (${doneChunks} of ${totalChunks} chunks)…`, percent: pct })
  }

  const [invoices, invoiceItems] = await Promise.all([
    fetchInBatches<Invoice>(invoiceCount, invSize, async (offset, limit) => {
      const res = await workspaceCall<{ invoices: Invoice[] }>("loadInvoicesChunk", [offset, limit])
      return res.invoices
    }, tick),
    fetchInBatches<InvoiceItem>(itemCount, itemSize, async (offset, limit) => {
      const res = await workspaceCall<{ invoiceItems: InvoiceItem[] }>("loadItemsChunk", [offset, limit])
      return res.invoiceItems
    }, tick),
  ])

  onProgress?.({ label: "Preparing analytics…", percent: 98 })
  return checkState({ ...rest, invoices, invoiceItems })
}

function applyPatch(updater: (current: SyncedState) => SyncedState): Promise<SyncedState> {
  if (!cachedState) return loadNeonWorkspace()
  const next = updater(cachedState)
  cachedState = next
  if (activeCacheKey && next.syncRevision) {
    void writeCachedSnapshot(activeCacheKey, next.syncRevision, next)
  }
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
      return loadNeonWorkspace()
    },
    closeWorkbook: async token => { await workspaceCall("closeWorkbook", [token], true) },
  },
  load: () => loadNeonWorkspace(),
  previewImportDeletion: id => workspaceCall("previewImportDeletion", [id]),
  confirmImportDeletion: async (...args) => {
    await workspaceCall("confirmImportDeletion", args)
    return loadNeonWorkspace()
  },
  saveFollowUp: async (...args) => {
    const res = await workspaceCall<{
      ok: true
      patch: {
        syncRevision: string
        customerId: string
        followUps: FollowUpEvent[]
        customer?: Customer
        customerMeta?: CustomerFollowUpMeta
      }
    }>("saveFollowUp", args)
    const { syncRevision, customerId, followUps, customer, customerMeta } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      customers: customer ? current.customers.map(c => c.id === customer.id ? customer : c) : current.customers,
      followUps: [...current.followUps.filter(ev => ev.customerId !== customerId), ...followUps],
      customerMeta: customerMeta
        ? { ...(current.customerMeta ?? {}), [customerMeta.customerId]: customerMeta }
        : current.customerMeta,
    }))
  },
  deleteFollowUp: async (customerId, eventId) => {
    const res = await workspaceCall<{
      ok: true
      patch: { syncRevision: string; customerId: string; followUps: FollowUpEvent[] }
    }>("deleteFollowUpEvent", [customerId, eventId])
    const { syncRevision, followUps } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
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
  saveCustomerContact: async (customerId, mobiles, email) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; customer: Customer } }>("saveCustomerContact", [customerId, mobiles, email])
    const { syncRevision, customer } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      customers: current.customers.map(c => c.id === customer.id ? customer : c),
    }))
  },
  saveFollowUpV2Config: async config => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; followUpV2Config: FollowUpV2Config } }>("saveFollowUpV2Config", [config])
    const { syncRevision, followUpV2Config } = res.patch
    return applyPatch(current => ({ ...current, syncRevision, followUpV2Config }))
  },
  assignCustomers: async assignments => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; updatedMeta: CustomerFollowUpMeta[] } }>("assignCustomers", [assignments])
    const { syncRevision, updatedMeta } = res.patch
    return applyPatch(current => {
      const nextMeta = { ...(current.customerMeta ?? {}) }
      for (const meta of updatedMeta) nextMeta[meta.customerId] = meta
      return { ...current, syncRevision, customerMeta: nextMeta }
    })
  },
  overrideCustomerPriority: async (customerId, priority) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; customerMeta?: CustomerFollowUpMeta } }>("overrideCustomerPriority", [customerId, priority])
    const { syncRevision, customerMeta } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      customerMeta: customerMeta
        ? { ...(current.customerMeta ?? {}), [customerMeta.customerId]: customerMeta }
        : current.customerMeta,
    }))
  },
  updateCustomerVerification: async (customerId, patch) => {
    const res = await workspaceCall<{ ok: true; patch: { syncRevision: string; customerMeta?: CustomerFollowUpMeta } }>("updateCustomerVerification", [customerId, patch])
    const { syncRevision, customerMeta } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      customerMeta: customerMeta
        ? { ...(current.customerMeta ?? {}), [customerMeta.customerId]: customerMeta }
        : current.customerMeta,
    }))
  },
  getCustomerAuditLog: async customerId => {
    const res = await workspaceCall<{ entries: FollowUpAuditEntry[] }>("getCustomerAuditLog", [customerId])
    return res.entries
  },
  saveProduct: async (...args) => {
    const res = await workspaceCall<{
      ok: true
      patch: {
        syncRevision: string
        productId: string
        categoryId: string
        nature: PurchasingNature
        standardRatePaise?: number | null
        mrpPaise?: number | null
        rateUpdatedAt?: string | null
      }
    }>("saveProduct", args)
    const { syncRevision, productId, categoryId, nature, standardRatePaise, mrpPaise, rateUpdatedAt } = res.patch
    return applyPatch(current => ({
      ...current,
      syncRevision,
      products: current.products.map(p => p.id === productId ? {
        ...p,
        categoryId,
        nature,
        ...(standardRatePaise !== undefined ? { standardRatePaise } : {}),
        ...(mrpPaise !== undefined ? { mrpPaise } : {}),
        ...(rateUpdatedAt !== undefined ? { rateUpdatedAt } : {}),
      } : p),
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

export interface CustomerEmailContext {
  customerId: string
  email: string
  altEmails: string[]
  contactPerson: string
  valueTier: string
  valueCategory: string
  unsubscribed: boolean
  recentEmail: { date: string; email: string } | null
  zohoConfigured: boolean
}

export async function fetchCustomerEmailContext(customerId: string, email?: string): Promise<CustomerEmailContext> {
  const qs = email ? `?email=${encodeURIComponent(email)}` : ""
  const response = await fetch(`/__ob/api/email/context/${encodeURIComponent(customerId)}${qs}`, {
    cache: "no-store",
    credentials: "same-origin",
  })
  return readJson<CustomerEmailContext>(response)
}

export async function saveCustomerEmailApi(customerId: string, email: string): Promise<{ email: string; syncRevision: string }> {
  const response = await fetch("/__ob/api/email/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customerId, email }),
    cache: "no-store",
    credentials: "same-origin",
  })
  return readJson<{ email: string; syncRevision: string }>(response)
}

export async function logCustomerEmailApi(payload: {
  customerId: string
  toEmail: string
  subject: string
  templateKey: string
  followUpBy?: string
  saveEmail?: boolean
  purchaseDate?: string | null
}): Promise<SyncedState | null> {
  const response = await fetch("/__ob/api/email/log", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    credentials: "same-origin",
  })
  const data = await readJson<{
    ok: boolean
    patch?: Partial<SyncedState> & { customerId?: string; customer?: SyncedState["customers"][number] }
  }>(response)
  if (cachedState && data.patch) {
    const updatedCustomer = data.patch.customer
    cachedState = {
      ...cachedState,
      ...(data.patch.syncRevision ? { syncRevision: data.patch.syncRevision } : {}),
      ...(data.patch.followUps ? { followUps: data.patch.followUps } : {}),
      ...(updatedCustomer ? {
        customers: cachedState.customers.map(c => c.id === updatedCustomer.id ? updatedCustomer : c),
      } : {}),
    }
    if (activeCacheKey && cachedState.syncRevision) {
      void writeCachedSnapshot(activeCacheKey, cachedState.syncRevision, cachedState)
    }
    return cachedState
  }
  return null
}

export async function saveUserTheme(theme: "light" | "dark"): Promise<"light" | "dark"> {
  const response = await fetch("/__ob/api/auth/theme", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theme }),
    cache: "no-store",
    credentials: "same-origin",
  })
  const data = await readJson<{ theme: "light" | "dark" }>(response)
  return data.theme
}

export async function logoutSession(): Promise<void> {
  cachedState = null
  activeCacheKey = ""
  await clearCachedSnapshot()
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

export async function previewAutomationRun() {
  return workspaceCall<{
    ok: true
    customersEvaluated: number
    plan: {
      runDateIst: string
      skippedReason: string | null
      eligibleCount: number
      carryForwards: Array<{ taskId: string; customerId: string; priority: string }>
      assignments: Array<{
        candidate: { customerId: string; customerName: string; priority: string; category: string; reasonSummary: string }
        assignedUserId: string
        assignedUserName: string
        isTemporaryReassignment: boolean
      }>
      backlog: Array<{ candidate: { customerId: string; customerName: string; priority: string }; reason: string }>
      skipReasons: Record<string, number>
      staffBreakdown: Record<string, {
        userId: string; name: string; target: number; carriedForward: number;
        completedToday: number; assignedNew: number; remainingCapacity: number;
        byCategory: Record<string, number>
      }>
      alerts: { unassignedUrgent: number; overloadedStaff: string[]; unavailableStaff: string[] }
    }
  }>("previewAutomation", [])
}

export async function executeAutomationRun() {
  return workspaceCall<{ ok: true; run: unknown; plan: unknown; customersEvaluated: number }>("runAutomation", [])
}

export async function saveAutomationConfigApi(patch: Record<string, unknown>) {
  return workspaceCall<{ ok: true; config: Record<string, unknown> }>("saveAutomationConfig", [patch])
}

export async function updateStaffAutomationApi(userId: string, patch: {
  dailyTaskTarget?: number
  automationEnabled?: boolean
  availabilityStatus?: "available" | "unavailable" | "on_leave" | "excluded"
  allocationRecurring?: number | null
  allocationReactivation?: number | null
  allocationDevelopment?: number | null
}) {
  return workspaceCall<{ ok: true; member: import("../domain/types").StaffAutomationMember }>("updateStaffAutomationSettings", [userId, patch])
}

export async function transferCustomerOwnershipApi(customerIds: string[], newOwnerUserId: string | null) {
  return workspaceCall<{ ok: true; count: number; ownerUserId: string | null; ownerName: string | null }>("transferCustomerOwnership", [customerIds, newOwnerUserId])
}

export async function reassignTaskApi(taskId: string, targetUserId: string, temporary: boolean) {
  return workspaceCall<{ ok: true; taskId: string; targetUserId: string; targetName: string; temporary: boolean }>("reassignTask", [taskId, targetUserId, temporary])
}

export async function markUserNotificationsReadApi(ids: string[]) {
  return workspaceCall<{ ok: true }>("markUserNotificationsRead", [ids])
}

export interface ProductRateRecord {
  productId: string
  name: string
  categoryId: string
  categoryName: string
  nature: PurchasingNature
  unit: string | null
  standardRatePaise: number | null
  mrpPaise: number | null
  billedLines: number
  customerCount: number
  latestRatePaise: number | null
  latestDate: string | null
  latestBillNo: string | null
  minRatePaise: number | null
  maxRatePaise: number | null
  avgRatePaise: number | null
  rateChanged: boolean
  varianceVsStandardPaise: number | null
  varianceVsStandardPct: number | null
  discountVsMrpPct: number | null
}

export interface ProductRateHistoryRecord {
  id: string
  billDate: string
  billNo: string
  customerName: string
  quantity: number
  unit: string | null
  ratePaise: number
}

export async function fetchProductRatesApi(fromDate?: string | null, toDate?: string | null) {
  return workspaceCall<{
    rows: ProductRateRecord[]
    coverageStart: string | null
    coveredThrough: string | null
  }>("loadProductRates", [fromDate ?? null, toDate ?? null])
}

export async function fetchProductRateHistoryApi(productId: string, fromDate?: string | null, toDate?: string | null) {
  return workspaceCall<{
    product: { id: string; name: string; unit: string | null; standardRatePaise: number | null; mrpPaise: number | null }
    entries: ProductRateHistoryRecord[]
  }>("loadProductRateHistory", [productId, fromDate ?? null, toDate ?? null])
}
