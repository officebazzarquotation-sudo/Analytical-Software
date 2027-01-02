import { randomUUID } from "node:crypto"
import { URL } from "node:url"
import { gzipSync } from "node:zlib"
import type { IncomingMessage, ServerResponse } from "node:http"
import { neon } from "@neondatabase/serverless"
import { z } from "zod"
import { businessToday } from "../src/domain/dates"
import { PURCHASING_NATURES } from "../src/domain/products/types"
import type { FollowUpInput } from "../src/domain/types"
import { planWorkbook } from "../src/services/workbook-import"
import type { WorkbookSheet } from "../src/services/workbook-types"
import {
  clearSessionCookie, countUsers, createSession, deleteSession,
  getSessionUser, hashPassword, setSessionCookie, verifyPassword,
  type SessionUser, type UserRole,
} from "./auth"
import {
  applyWorkbookToNeon, confirmImportDeletionDb, getSyncState,
  loadBootstrapState, loadCustomerAuditLogDb, loadCustomerEmailContextDb, loadInvoicesChunk, loadItemsChunk,
  loadProductRateHistoryDb, loadProductRatesDb, loadWorkspaceState, logCustomerEmailDb,
  markNotificationsReadDb, overrideCustomerPriorityDb, previewImportDeletionDb,
  deleteFollowUpEventDb,
  saveCustomerContactDb, saveCustomerEmailDb, saveCustomerMobilesDb, saveFollowUpDb, saveFollowUpV2ConfigDb,
  saveProductDb, saveSettingsDb, updateCustomerVerificationDb,
} from "./neon-db"
import { isInternalEmail, isValidCustomerEmail } from "../src/domain/follow-ups/email-templates"
import {
  isIndividualStaff,
  loadV3BootstrapSlice,
  markUserNotificationsReadDb,
} from "./v3-db"
import { COMMUNICATION_METHODS, FOLLOW_UP_OUTCOMES, PRIORITY_LEVELS, PROSPECT_REASONS, VERIFICATION_STATUSES } from "../src/domain/types"
import { runOwnerAiChat } from "./ai-rag"
import { runStaffFollowUpAiChat } from "./staff-ai-rag"

const textList = z.array(z.string())
const mobileEdit = z.object({ before: textList, after: textList })
const settingsSchema = z.object({
  companyName: z.string().trim().min(1).max(60),
  financialYear: z.number().int(),
  amountType: z.enum(["gross", "gst", "net"]),
  dateFormat: z.enum(["DD/MM/YYYY", "DD MMM YYYY", "YYYY-MM-DD"]),
  theme: z.enum(["light", "dark"]),
})
const loginIdField = z.string().trim().min(1, "Enter a login ID.").max(180, "Login ID is too long.").transform(v => v.toLowerCase())
const setupSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(100),
  email: loginIdField,
  password: z.string().min(8, "Use at least 8 characters for the password.").max(200),
})
const loginSchema = z.object({
  email: loginIdField,
  password: z.string().min(1, "Enter your password.").max(200),
})
const themePreferenceSchema = z.object({
  theme: z.enum(["light", "dark"]),
})
const createUserSchema = setupSchema.extend({
  role: z.enum(["owner", "staff"]),
})
const updateUserSchema = z.object({
  active: z.boolean().optional(),
  role: z.enum(["owner", "staff"]).optional(),
  password: z.string().min(8, "Use at least 8 characters for the password.").max(200).optional(),
})
const aiChatSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1, "Enter a message.").max(2000, "Message is too long."),
  })).min(1, "Enter a message.").max(20, "Conversation history is too long."),
})

type OpenWorkbook = {
  userId: string
  expires: number
  sheets: WorkbookSheet[]
  plan?: ReturnType<typeof planWorkbook>
  syncRevision?: string
}

const openWorkbooks = new Map<string, OpenWorkbook>()

export interface NeonApiOptions {
  databaseUrl: string
  geminiApiKey?: string
  geminiStaffApiKey?: string
  geminiStaffFallbackApiKey?: string
  readWorkbook?: (base64: string) => Promise<WorkbookSheet[]>
}

function sendJson(request: IncomingMessage, response: ServerResponse, status: number, body: unknown) {
  const raw = Buffer.from(JSON.stringify(body), "utf8")
  response.statusCode = status
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  response.setHeader("Cache-Control", "no-store")
  const accept = String(request.headers["accept-encoding"] ?? "")
  if (raw.length > 2048 && accept.includes("gzip")) {
    const zipped = gzipSync(raw)
    response.setHeader("Content-Encoding", "gzip")
    response.setHeader("Vary", "Accept-Encoding")
    response.end(zipped)
    return
  }
  response.end(raw)
}

async function readBody(request: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  if ("body" in request && (request as { body?: unknown }).body !== undefined) {
    const parsed = (request as { body?: unknown }).body
    return typeof parsed === "string" ? JSON.parse(parsed) : parsed
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new Error("The request payload is too large.")
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown
}

function requireOwner(user: SessionUser, response: ServerResponse, request: IncomingMessage): boolean {
  if (user.role !== "owner") {
    sendJson(request, response, 403, { error: "Owner access is required for this action." })
    return false
  }
  return true
}

export async function handleNeonApi(
  request: IncomingMessage,
  response: ServerResponse,
  rawPath: string,
  options: NeonApiOptions,
) {
  if (!options.databaseUrl) {
    sendJson(request, response, 200, { mode: "demo" })
    return
  }
  const sql = neon(options.databaseUrl)
  const path = new URL(rawPath || "/", "http://127.0.0.1").pathname.replace(/\/+$/, "") || "/"
  const method = (request.method ?? "GET").toUpperCase()

  try {
    // Task allocation cron disabled in shared Follow-up Management workflow
    if ((method === "GET" || method === "POST") && path === "/cron/daily-follow-ups") {
      sendJson(request, response, 410, { error: "Automated task allocation cron is disabled." })
      return
    }

    // Public auth state check
    if (method === "GET" && path === "/auth/me") {
      const [userCount, user, sync] = await Promise.all([
        countUsers(sql),
        getSessionUser(sql, request),
        getSyncState(sql),
      ])
      sendJson(request, response, 200, {
        mode: "neon",
        needsSetup: userCount === 0,
        user,
        syncRevision: sync.revision,
      })
      return
    }

    // First-run Owner bootstrap (strictly disabled once any account exists)
    if (method === "POST" && path === "/auth/setup") {
      const parsed = setupSchema.safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      if ((await countUsers(sql)) > 0) {
        sendJson(request, response, 403, { error: "An account already exists. Please sign in." })
        return
      }
      const id = "user-" + randomUUID()
      const passwordHash = hashPassword(parsed.data.password)
      const inserted = await sql.query(
        `INSERT INTO app_users (id, name, email, role, password_hash, active)
         SELECT $1, $2, $3, 'owner', $4, true
          WHERE NOT EXISTS (SELECT 1 FROM app_users)
         RETURNING id, name, email, role, active`,
        [id, parsed.data.name, parsed.data.email, passwordHash],
      )
      const created = inserted[0] as SessionUser | undefined
      if (!created) {
        sendJson(request, response, 403, { error: "An account already exists. Please sign in." })
        return
      }
      const token = await createSession(sql, created.id, String(request.headers["user-agent"] ?? ""))
      setSessionCookie(response, request, token)
      sendJson(request, response, 201, { user: created })
      return
    }

    if (method === "POST" && path === "/auth/login") {
      const parsed = loginSchema.safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      const rows = await sql.query(
        `SELECT id, name, email, role, active, password_hash, theme_preference
           FROM app_users
          WHERE lower(email) = $1 OR lower(name) = $1 OR lower(id) = $1
          LIMIT 1`,
        [parsed.data.email],
      )
      const user = rows[0] as (SessionUser & { password_hash: string | null; theme_preference?: "light" | "dark" | null }) | undefined
      if (!user || !user.active || !verifyPassword(parsed.data.password, user.password_hash)) {
        sendJson(request, response, 401, { error: "Invalid login ID or password." })
        return
      }
      const token = await createSession(sql, user.id, String(request.headers["user-agent"] ?? ""))
      setSessionCookie(response, request, token)
      sendJson(request, response, 200, {
        user: {
          id: user.id, name: user.name, email: user.email, role: user.role, active: user.active,
          ...(user.theme_preference === "light" || user.theme_preference === "dark" ? { theme: user.theme_preference } : {}),
        },
      })
      return
    }

    if (method === "POST" && path === "/auth/logout") {
      await deleteSession(sql, request)
      clearSessionCookie(response, request)
      sendJson(request, response, 200, { ok: true })
      return
    }

    // All remaining routes require an authenticated session.
    const user = await getSessionUser(sql, request)
    if (!user) {
      sendJson(request, response, 401, { error: "Please sign in to access the workspace." })
      return
    }

    if (method === "GET" && path === "/sync") {
      sendJson(request, response, 200, await getSyncState(sql))
      return
    }

    // Per-user theme preference (any authenticated Owner or Staff updates only their own row)
    if (method === "PATCH" && path === "/auth/theme") {
      const parsed = themePreferenceSchema.safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      await sql.query(
        `UPDATE app_users SET theme_preference = $2 WHERE id = $1`,
        [user.id, parsed.data.theme],
      )
      sendJson(request, response, 200, { theme: parsed.data.theme })
      return
    }

    // Owner-only AI Database RAG assistant
    if (method === "POST" && path === "/ai/chat") {
      if (!requireOwner(user, response, request)) return
      const parsed = aiChatSchema.safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      const apiKey = (options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "").trim()
      if (!apiKey) {
        sendJson(request, response, 503, { error: "GEMINI_API_KEY is not configured on the server." })
        return
      }
      const result = await runOwnerAiChat(sql, apiKey, parsed.data.messages)
      sendJson(request, response, 200, result)
      return
    }

    // Staff-only non-financial Follow-up AI assistant (GEMINI_API_KEY_2 with GEMINI_API_KEY_3 failover)
    if (method === "POST" && path === "/ai/staff-chat") {
      if (user.role !== "staff") {
        sendJson(request, response, 403, { error: "Staff access is required for the Follow-up AI Assistant." })
        return
      }
      const parsed = aiChatSchema.safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      const primaryKey = (options.geminiStaffApiKey ?? process.env.GEMINI_API_KEY_2 ?? "").trim()
      const fallbackKey = (options.geminiStaffFallbackApiKey ?? process.env.GEMINI_API_KEY_3 ?? "").trim()
      const apiKeys = [...new Set([primaryKey, fallbackKey].filter(Boolean))]
      if (!apiKeys.length) {
        sendJson(request, response, 503, { error: "GEMINI_API_KEY_2 / GEMINI_API_KEY_3 is not configured on the server." })
        return
      }
      const result = await runStaffFollowUpAiChat(sql, apiKeys, parsed.data.messages)
      sendJson(request, response, 200, result)
      return
    }

    // Email composer context, save manual company email, and log sent/opened email
    if (method === "GET" && path.startsWith("/email/context/")) {
      const url = new URL(rawPath || "/", "http://127.0.0.1")
      const customerId = decodeURIComponent(path.slice("/email/context/".length))
      const checkEmail = url.searchParams.get("email") ?? undefined
      const ctx = await loadCustomerEmailContextDb(sql, customerId, checkEmail)
      sendJson(request, response, 200, ctx)
      return
    }

    if (method === "POST" && path === "/email/contact") {
      const parsed = z.object({
        customerId: z.string().min(1),
        email: z.string().trim().min(4).max(180),
      }).safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      if (!isValidCustomerEmail(parsed.data.email)) {
        sendJson(request, response, 400, { error: "Enter a valid company email address." })
        return
      }
      if (isInternalEmail(parsed.data.email)) {
        sendJson(request, response, 400, { error: "Internal @officebazzar.com emails cannot be saved as customer contacts." })
        return
      }
      const result = await saveCustomerEmailDb(sql, parsed.data.customerId, parsed.data.email)
      sendJson(request, response, 200, result)
      return
    }

    if (method === "POST" && path === "/email/log") {
      const parsed = z.object({
        customerId: z.string().min(1),
        toEmail: z.string().trim().min(4).max(180),
        subject: z.string().trim().min(1).max(240),
        templateKey: z.string().trim().min(1).max(80),
        followUpBy: z.string().trim().max(100).optional(),
        saveEmail: z.boolean().optional(),
        purchaseDate: z.string().nullable().optional(),
      }).safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      if (!isValidCustomerEmail(parsed.data.toEmail)) {
        sendJson(request, response, 400, { error: "Enter a valid recipient email address." })
        return
      }
      if (isInternalEmail(parsed.data.toEmail)) {
        sendJson(request, response, 400, { error: "Cannot log emails sent to internal @officebazzar.com addresses." })
        return
      }
      const followUpBy = isIndividualStaff(user) ? user.name : (parsed.data.followUpBy?.trim() || user.name || "Owner")
      const creditedUserId = isIndividualStaff(user) ? user.id : null
      const patch = await logCustomerEmailDb(sql, user.role, user.id, user.name || user.email, {
        customerId: parsed.data.customerId,
        toEmail: parsed.data.toEmail,
        subject: parsed.data.subject,
        templateKey: parsed.data.templateKey,
        followUpBy,
        saveEmail: parsed.data.saveEmail,
        purchaseDate: parsed.data.purchaseDate ?? null,
        creditedUserId,
      })
      sendJson(request, response, 200, { ok: true, patch })
      return
    }

    // Owner-only user management
    if (path === "/users" && method === "GET") {
      if (!requireOwner(user, response, request)) return
      const rows = await sql.query(
        `SELECT id, name, email, role, active, created_at::text AS created_at FROM app_users ORDER BY created_at ASC`,
      )
      sendJson(request, response, 200, { users: rows })
      return
    }

    if (path === "/users" && method === "POST") {
      if (!requireOwner(user, response, request)) return
      const parsed = createUserSchema.safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      const id = "user-" + randomUUID()
      const rows = await sql.query(
        `INSERT INTO app_users (id, name, email, role, password_hash, active)
         VALUES ($1, $2, $3, $4, $5, true)
         RETURNING id, name, email, role, active, created_at::text AS created_at`,
        [id, parsed.data.name, parsed.data.email, parsed.data.role, hashPassword(parsed.data.password)],
      )
      // Bump sync revision so all browsers & IndexedDB caches immediately reflect the new staff member
      await sql.query(
        `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
         ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
      )
      const sync = await getSyncState(sql)
      sendJson(request, response, 201, { user: rows[0], syncRevision: sync.revision })
      return
    }

    if (path.startsWith("/users/") && method === "PATCH") {
      if (!requireOwner(user, response, request)) return
      const targetId = decodeURIComponent(path.slice("/users/".length))
      const parsed = updateUserSchema.safeParse(await readBody(request))
      if (!parsed.success) {
        sendJson(request, response, 400, { error: parsed.error.issues[0].message })
        return
      }
      const targetRows = await sql.query(`SELECT id, role, active FROM app_users WHERE id = $1`, [targetId])
      const target = targetRows[0] as { id: string; role: UserRole; active: boolean } | undefined
      if (!target) {
        sendJson(request, response, 404, { error: "User not found." })
        return
      }
      const nextRole = parsed.data.role ?? target.role
      const nextActive = parsed.data.active ?? target.active
      if (target.role === "owner" && (nextRole !== "owner" || !nextActive)) {
        const owners = await sql.query(`SELECT count(*)::int AS c FROM app_users WHERE role = 'owner' AND active = true`)
        if (Number((owners[0] as { c: number }).c) <= 1) {
          sendJson(request, response, 400, { error: "At least one active Owner account is required." })
          return
        }
      }
      if (parsed.data.password) {
        await sql.query(
          `UPDATE app_users SET role = $2, active = $3, password_hash = $4 WHERE id = $1`,
          [targetId, nextRole, nextActive, hashPassword(parsed.data.password)],
        )
      } else {
        await sql.query(
          `UPDATE app_users SET role = $2, active = $3 WHERE id = $1`,
          [targetId, nextRole, nextActive],
        )
      }
      if (!nextActive) {
        await sql.query(`DELETE FROM user_sessions WHERE user_id = $1`, [targetId])
      }
      const updated = await sql.query(
        `SELECT id, name, email, role, active, created_at::text AS created_at FROM app_users WHERE id = $1`,
        [targetId],
      )
      await sql.query(
        `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
         ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
      )
      const sync = await getSyncState(sql)
      sendJson(request, response, 200, { user: updated[0], syncRevision: sync.revision })
      return
    }

    // Excel workbook import routes (Owner only)
    if (method === "POST" && path === "/workspace/workbook") {
      if (!requireOwner(user, response, request)) return
      if (!options.readWorkbook) {
        sendJson(request, response, 501, { error: "Excel workbook parsing is available on the Node/local server runtime." })
        return
      }
      const { action, args } = z.object({ action: z.string(), args: z.array(z.unknown()) }).parse(
        await readBody(request, 32 * 1024 * 1024 + 1024),
      )
      for (const [token, entry] of openWorkbooks) {
        if (entry.expires < Date.now()) openWorkbooks.delete(token)
      }
      const identifier = z.string().min(1)
      if (action === "openWorkbook") {
        const base64 = z.string().min(8).max(32 * 1024 * 1024).parse(args[0])
        const sheets = await options.readWorkbook(base64)
        const token = randomUUID()
        openWorkbooks.set(token, { userId: user.id, sheets, expires: Date.now() + 15 * 60_000 })
        sendJson(request, response, 200, { token, sheets: sheets.map(sheet => sheet.name) })
        return
      }
      const token = z.uuid().parse(args[0])
      const opened = openWorkbooks.get(token)
      if (!opened || opened.userId !== user.id) {
        if (action === "closeWorkbook") { sendJson(request, response, 200, null); return }
        sendJson(request, response, 400, { error: "The workbook session expired. Browse for the file again." })
        return
      }
      if (action === "closeWorkbook") {
        openWorkbooks.delete(token)
        sendJson(request, response, 200, null)
        return
      }
      if (action === "previewWorkbook") {
        opened.plan = undefined
        const type = z.enum(["invoice", "items"]).parse(args[1])
        const selected = new Set(z.array(identifier).min(1).max(100).parse(args[2]))
        const sheets = opened.sheets.filter(sheet => selected.has(sheet.name))
        if (sheets.length !== selected.size) throw new Error("Select worksheets from the opened workbook.")
        const current = await loadWorkspaceState(sql, "owner")
        const plan = planWorkbook(current, sheets, type, businessToday())
        opened.plan = plan
        opened.syncRevision = current.syncRevision
        opened.expires = Date.now() + 15 * 60_000
        sendJson(request, response, 200, plan.preview)
        return
      }
      if (action === "confirmWorkbook") {
        const previewId = z.string().parse(args[1])
        if (!opened.plan || opened.plan.preview.token !== previewId) {
          throw new Error("Validate and preview this workbook again before saving.")
        }
        const current = await loadWorkspaceState(sql, "owner")
        if (opened.syncRevision !== current.syncRevision) {
          throw new Error("The database changed. Validate again before confirming.")
        }
        await applyWorkbookToNeon(sql, user.id, current, opened.plan, new Date().toISOString())
        openWorkbooks.delete(token)
        sendJson(request, response, 200, { ok: true })
        return
      }
      sendJson(request, response, 400, { error: "This workbook action is unavailable." })
      return
    }

    // Core repository actions
    if (method === "POST" && path === "/workspace") {
      const { action, args } = z.object({ action: z.string(), args: z.array(z.unknown()) }).parse(await readBody(request))
      const identifier = z.string().min(1)

      switch (action) {
        case "load": {
          const [base, v3] = await Promise.all([
            loadWorkspaceState(sql, user.role),
            loadV3BootstrapSlice(sql, user),
          ])
          sendJson(request, response, 200, {
            ...base,
            followUpV2Config: { ...base.followUpV2Config, ...v3.configExtras },
            staffMembers: v3.staffMembers,
            autoTasks: v3.autoTasks,
            automationRuns: v3.automationRuns,
            userNotifications: v3.userNotifications,
          })
          return
        }
        case "loadBootstrap": {
          const [base, v3] = await Promise.all([
            loadBootstrapState(sql, user.role),
            loadV3BootstrapSlice(sql, user),
          ])
          sendJson(request, response, 200, {
            ...base,
            followUpV2Config: { ...base.followUpV2Config, ...v3.configExtras },
            staffMembers: v3.staffMembers,
            autoTasks: v3.autoTasks,
            automationRuns: v3.automationRuns,
            userNotifications: v3.userNotifications,
          })
          return
        }
        case "loadInvoicesChunk": {
          const offset = z.number().int().min(0).parse(args[0])
          const limit = z.number().int().min(1).max(10_000).parse(args[1] ?? 10_000)
          const invoices = await loadInvoicesChunk(sql, user.role, offset, limit)
          sendJson(request, response, 200, { invoices })
          return
        }
        case "loadItemsChunk": {
          const offset = z.number().int().min(0).parse(args[0])
          const limit = z.number().int().min(1).max(15_000).parse(args[1] ?? 15_000)
          const invoiceItems = await loadItemsChunk(sql, user.role, offset, limit)
          sendJson(request, response, 200, { invoiceItems })
          return
        }
        case "saveFollowUp": {
          const [customerId, purchaseDate, rawForm, reasons, mobiles, submission, v2Extra] = args
          const cid = identifier.parse(customerId)
          const extraObj = v2Extra && typeof v2Extra === "object"
            ? v2Extra as Record<string, unknown>
            : undefined
          const form = { ...(rawForm as FollowUpInput) }
          if (Array.isArray(form.communicationMethods) && form.communicationMethods.length > 0) {
            const parsedMethods = z.array(z.enum(COMMUNICATION_METHODS)).min(1).max(3).parse(form.communicationMethods)
            form.communicationMethods = [...new Set(parsedMethods)]
            form.communicationMethod = form.communicationMethods[0]
          } else {
            form.communicationMethod = z.enum(COMMUNICATION_METHODS).parse(form.communicationMethod)
            form.communicationMethods = [form.communicationMethod]
          }

          // Shared customer follow-up list: all authorised staff can update any customer.
          // Individual staff logins remain strictly locked to their own Follow-up By identity.
          let creditedUserId: string | null = null
          if (isIndividualStaff(user)) {
            form.followUpBy = user.name
            creditedUserId = user.id
          } else if (user.role === "owner" && typeof extraObj?.creditedUserId === "string" && extraObj.creditedUserId) {
            creditedUserId = extraObj.creditedUserId
          }

          // Safe concurrent-update detection: if another team member saved a newer event
          // while this drawer was open, notify the caller with HTTP 409 before overwriting.
          if (extraObj && "expectedLatestEventId" in extraObj) {
            const expectedId = typeof extraObj.expectedLatestEventId === "string" ? extraObj.expectedLatestEventId : null
            const latestRows = await sql.query(
              `SELECT id FROM follow_up_events WHERE customer_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
              [cid],
            )
            const currentLatestId = (latestRows[0] as { id?: string } | undefined)?.id ?? null
            if (currentLatestId !== expectedId) {
              sendJson(request, response, 409, {
                error: "Another team member updated this customer just now. Close and reopen to review the latest communication before saving.",
                conflict: true,
              })
              return
            }
          }

          const patch = await saveFollowUpDb(
            sql, user.role, user.id,
            cid,
            z.string().nullable().parse(purchaseDate),
            form,
            textList.nullish().parse(reasons) ?? undefined,
            mobileEdit.nullish().parse(mobiles) ?? undefined,
            identifier.nullish().parse(submission) ?? undefined,
            {
              actorAccount: user.name || user.email,
              creditedUserId,
              outcome: extraObj?.outcome ? z.enum(FOLLOW_UP_OUTCOMES).parse(extraObj.outcome) : undefined,
              customerRequirements: typeof extraObj?.customerRequirements === "string" ? extraObj.customerRequirements : undefined,
              nextTime: typeof extraObj?.nextTime === "string" ? extraObj.nextTime : undefined,
              nextAction: typeof extraObj?.nextAction === "string" ? extraObj.nextAction : undefined,
              priority: extraObj?.priority ? z.enum(PRIORITY_LEVELS).parse(extraObj.priority) : undefined,
              verificationStatus: extraObj?.verificationStatus ? z.enum(VERIFICATION_STATUSES).parse(extraObj.verificationStatus) : undefined,
              prospectReason: extraObj?.prospectReason === null
                ? null
                : extraObj?.prospectReason ? z.enum(PROSPECT_REASONS).parse(extraObj.prospectReason) : undefined,
              suspendUntil: extraObj?.suspendUntil === null
                ? null
                : typeof extraObj?.suspendUntil === "string" ? extraObj.suspendUntil : undefined,
              autoFollowupDisabled: typeof extraObj?.autoFollowupDisabled === "boolean" ? extraObj.autoFollowupDisabled : undefined,
            },
          )
          // Keep credited_user_id and completed_at synced cleanly on follow_up_events & follow_up_tasks
          const savedEv = patch.followUps.at(-1)
          if (savedEv && (creditedUserId || form.status === "Completed")) {
            if (creditedUserId) {
              await sql.query(`UPDATE follow_up_events SET credited_user_id = $2 WHERE id = $1`, [savedEv.id, creditedUserId]).catch(() => {})
            }
            if (form.status === "Completed") {
              await sql.query(
                `UPDATE follow_up_tasks SET status = 'Completed', completed_at = now(), completed_by_user_id = $2, updated_at = now()
                  WHERE customer_id = $1 AND status <> 'Completed'`,
                [cid, user.id],
              ).catch(() => {})
            }
          }
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "deleteFollowUpEvent": {
          if (!requireOwner(user, response, request)) return
          const patch = await deleteFollowUpEventDb(
            sql, user.id, user.name || user.email,
            identifier.parse(args[0]),
            identifier.parse(args[1]),
          )
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "previewAutomation":
        case "runAutomation":
        case "saveAutomationConfig":
        case "updateStaffAutomationSettings":
        case "transferCustomerOwnership":
        case "reassignTask":
        case "assignCustomers": {
          sendJson(request, response, 410, { error: "Task allocation and customer assignment are disabled in the shared Follow-up Management workflow." })
          return
        }
        case "markUserNotificationsRead": {
          const ids = textList.parse(args[0] ?? [])
          await markUserNotificationsReadDb(sql, user.id, ids)
          sendJson(request, response, 200, { ok: true })
          return
        }
        case "saveCustomerMobiles": {
          const patch = await saveCustomerMobilesDb(sql, identifier.parse(args[0]), mobileEdit.parse(args[1]))
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "saveCustomerContact": {
          const patch = await saveCustomerContactDb(
            sql, user.id, user.name || user.email,
            identifier.parse(args[0]),
            textList.parse(args[1]),
            z.string().max(180).parse(args[2] ?? ""),
          )
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "saveFollowUpV2Config": {
          if (!requireOwner(user, response, request)) return
          const patch = await saveFollowUpV2ConfigDb(sql, user.id, user.name || user.email, args[0] as Record<string, unknown>)
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "overrideCustomerPriority": {
          if (!requireOwner(user, response, request)) return
          const patch = await overrideCustomerPriorityDb(
            sql, user.id, user.name || user.email,
            identifier.parse(args[0]),
            args[1] === null ? null : z.enum(PRIORITY_LEVELS).parse(args[1]),
          )
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "updateCustomerVerification": {
          const payload = z.object({
            verificationStatus: z.enum(VERIFICATION_STATUSES),
            verificationNotes: z.string().max(500).optional(),
            prospectReason: z.enum(PROSPECT_REASONS).nullable().optional(),
            clearSuspension: z.boolean().optional(),
          }).parse(args[1])
          const patch = await updateCustomerVerificationDb(
            sql, user.role, user.id, user.name || user.email,
            identifier.parse(args[0]),
            payload,
          )
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "getCustomerAuditLog": {
          sendJson(request, response, 200, await loadCustomerAuditLogDb(sql, identifier.parse(args[0])))
          return
        }
        case "loadProductRates": {
          const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
          const result = await loadProductRatesDb(sql, optDate.parse(args[0]), optDate.parse(args[1]))
          sendJson(request, response, 200, result)
          return
        }
        case "loadProductRateHistory": {
          const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
          const result = await loadProductRateHistoryDb(sql, identifier.parse(args[0]), optDate.parse(args[1]), optDate.parse(args[2]))
          sendJson(request, response, 200, result)
          return
        }
        case "markNotificationsRead": {
          const patch = await markNotificationsReadDb(sql, textList.parse(args[0]))
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "saveProduct": {
          if (!requireOwner(user, response, request)) return
          const ratesSchema = z.object({
            standardRatePaise: z.number().int().min(0).max(999_999_999_99).nullable().optional(),
            mrpPaise: z.number().int().min(0).max(999_999_999_99).nullable().optional(),
          }).optional()
          const patch = await saveProductDb(
            sql,
            identifier.parse(args[0]),
            identifier.parse(args[1]),
            z.enum(PURCHASING_NATURES).parse(args[2]),
            ratesSchema.parse(args[3]),
            user.id,
          )
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "saveSettings": {
          if (!requireOwner(user, response, request)) return
          const patch = await saveSettingsDb(sql, settingsSchema.parse(args[0]))
          sendJson(request, response, 200, { ok: true, patch })
          return
        }
        case "previewImportDeletion":
          if (!requireOwner(user, response, request)) return
          sendJson(request, response, 200, await previewImportDeletionDb(sql, identifier.parse(args[0])))
          return
        case "confirmImportDeletion":
          if (!requireOwner(user, response, request)) return
          await confirmImportDeletionDb(sql, user.id, identifier.parse(args[0]), identifier.parse(args[1]))
          sendJson(request, response, 200, { ok: true })
          return
        default:
          sendJson(request, response, 400, { error: "This action is unavailable." })
          return
      }
    }

    sendJson(request, response, 404, { error: "Unknown API endpoint." })
  } catch (error) {
    const code = (error as { code?: string | number })?.code
    const isPgCode = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
    const message = error instanceof z.ZodError
      ? error.issues[0]?.message ?? "The request contains invalid fields."
      : code === "23505"
        ? "An account or record with that unique value already exists."
        : error instanceof Error && !isPgCode
          ? error.message
          : "Database operation failed."
    sendJson(request, response, 400, { error: message })
  }
}
