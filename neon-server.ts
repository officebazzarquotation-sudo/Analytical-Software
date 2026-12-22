import { URL } from "node:url"
import { Worker } from "node:worker_threads"
import type { IncomingMessage, ServerResponse } from "node:http"
import { neon } from "@neondatabase/serverless"
import { createRealtime, rawSql } from "@neon/realtime/server"
import { loadEnv, type Connect, type Plugin } from "vite"
import { z } from "zod"
import { handleNeonApi } from "./server/neon-api"
import type { WorkbookSheet } from "./src/services/workbook-types"

function readWorkbookWorker(base64: string): Promise<WorkbookSheet[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./workbook-reader.mjs", import.meta.url), {
      workerData: base64, resourceLimits: { maxOldGenerationSizeMb: 512 },
    })
    const timer = setTimeout(() => {
      void worker.terminate()
      reject(new Error("Excel parsing timed out. Split the workbook into smaller reports."))
    }, 45_000)
    worker.once("message", (result: { sheets?: WorkbookSheet[]; error?: string }) => {
      clearTimeout(timer)
      if (result.sheets) resolve(result.sheets)
      else reject(new Error(result.error ?? "The workbook could not be opened."))
    })
    worker.once("error", () => {
      clearTimeout(timer)
      reject(new Error("The workbook could not be opened. Try a smaller valid XLS or XLSX file."))
    })
    worker.once("exit", () => {
      clearTimeout(timer)
      reject(new Error("The Excel reader exited before returning a workbook."))
    })
  })
}

type ServiceCheck = {
  configured: boolean
  ok: boolean
  detail: string
  meta?: Record<string, string | number | boolean | null>
}

const chatSchema = z.object({
  model: z.string().trim().min(1).max(100),
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant"]),
    content: z.string().min(1).max(4000),
  })).min(1).max(20),
})

function send(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  response.setHeader("Cache-Control", "no-store")
  response.end(JSON.stringify(body))
}

function isLoopback(request: IncomingMessage) {
  const host = request.headers.host ?? ""
  const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
  const loopbackAddress = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "")
  return loopbackHost && loopbackAddress
}

async function readJson(request: IncomingMessage, limit = 32_768) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new Error("Request payload is too large.")
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown
}

function neonEnv() {
  const loaded = loadEnv("", process.cwd(), "")
  const get = (key: string) => process.env[key] || loaded[key] || ""
  return {
    databaseUrl: get("DATABASE_URL"),
    databaseUrlUnpooled: get("DATABASE_URL_UNPOOLED"),
    branch: get("NEON_BRANCH"),
    branchId: get("NEON_BRANCH_ID"),
    authBaseUrl: get("NEON_AUTH_BASE_URL").replace(/\/+$/, ""),
    authJwksUrl: get("NEON_AUTH_JWKS_URL"),
    functionHostSuffix: get("NEON_FUNCTION_HOST_SUFFIX"),
    aiGatewayBaseUrl: get("NEON_AI_GATEWAY_BASE_URL").replace(/\/+$/, ""),
    aiGatewayToken: get("NEON_AI_GATEWAY_TOKEN"),
    realtimeUrl: get("NEON_REALTIME_URL"),
    realtimeSecret: get("NEON_REALTIME_SECRET"),
  }
}

function databaseName(url: string) {
  try { return new URL(url).pathname.slice(1) || "neondb" }
  catch { return "neondb" }
}

function functionUrl(env: ReturnType<typeof neonEnv>, name: string) {
  const suffix = env.functionHostSuffix.startsWith(".") ? env.functionHostSuffix : "." + env.functionHostSuffix
  return `https://${env.branchId}-${name}${suffix}/`
}

async function checkPostgres(env: ReturnType<typeof neonEnv>): Promise<ServiceCheck> {
  if (!env.databaseUrl) return { configured: false, ok: false, detail: "DATABASE_URL is not set." }
  try {
    const sql = neon(env.databaseUrl)
    const rows = await sql`
      SELECT
        current_database() AS database,
        current_setting('TimeZone') AS timezone,
        now()::text AS server_time,
        (SELECT count(*)::int FROM information_schema.tables WHERE table_schema = 'public') AS table_count
    `
    const row = rows[0] as { database: string; timezone: string; server_time: string; table_count: number }
    return {
      configured: true,
      ok: true,
      detail: `Connected to ${row.database} (${row.table_count} public tables).`,
      meta: { database: row.database, timezone: row.timezone, serverTime: row.server_time, tableCount: row.table_count },
    }
  } catch (error) {
    return { configured: true, ok: false, detail: error instanceof Error ? error.message : "Postgres check failed." }
  }
}

async function checkAuth(env: ReturnType<typeof neonEnv>): Promise<ServiceCheck> {
  if (!env.authBaseUrl || !env.authJwksUrl) {
    return { configured: false, ok: false, detail: "NEON_AUTH_BASE_URL or NEON_AUTH_JWKS_URL is not set." }
  }
  try {
    const [jwksRes, sessionRes] = await Promise.all([
      fetch(env.authJwksUrl, { signal: AbortSignal.timeout(10_000) }),
      fetch(`${env.authBaseUrl}/get-session`, { signal: AbortSignal.timeout(10_000) }),
    ])
    const jwks = jwksRes.ok ? await jwksRes.json() as { keys?: unknown[] } : null
    const keyCount = Array.isArray(jwks?.keys) ? jwks.keys.length : 0
    const ok = jwksRes.ok && keyCount > 0 && sessionRes.status < 500
    return {
      configured: true,
      ok,
      detail: ok ? `JWKS reachable (${keyCount} keys); session endpoint HTTP ${sessionRes.status}.` : `JWKS HTTP ${jwksRes.status}, session HTTP ${sessionRes.status}.`,
      meta: { baseUrl: env.authBaseUrl, jwksStatus: jwksRes.status, jwksKeyCount: keyCount, sessionStatus: sessionRes.status },
    }
  } catch (error) {
    return { configured: true, ok: false, detail: error instanceof Error ? error.message : "Neon Auth check failed." }
  }
}

async function checkFunctions(env: ReturnType<typeof neonEnv>): Promise<ServiceCheck> {
  if (!env.branchId || !env.functionHostSuffix) {
    return { configured: false, ok: false, detail: "NEON_BRANCH_ID or NEON_FUNCTION_HOST_SUFFIX is not set." }
  }
  const url = functionUrl(env, "hello")
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    const body = (await response.text()).slice(0, 200)
    return {
      configured: true,
      ok: response.ok,
      detail: response.ok ? `hello function responded: ${body}` : `hello function returned HTTP ${response.status}.`,
      meta: { url, status: response.status, body },
    }
  } catch (error) {
    return { configured: true, ok: false, detail: error instanceof Error ? error.message : "Function check failed.", meta: { url } }
  }
}

async function checkAiGateway(env: ReturnType<typeof neonEnv>): Promise<ServiceCheck> {
  if (!env.aiGatewayBaseUrl || !env.aiGatewayToken) {
    return { configured: false, ok: false, detail: "NEON_AI_GATEWAY_BASE_URL or NEON_AI_GATEWAY_TOKEN is not set." }
  }
  try {
    const response = await fetch(`${env.aiGatewayBaseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${env.aiGatewayToken}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      const text = (await response.text()).slice(0, 240)
      return {
        configured: true,
        ok: false,
        detail: `AI Gateway /v1/models returned HTTP ${response.status}${text ? `: ${text}` : "."}`,
        meta: { baseUrl: env.aiGatewayBaseUrl, status: response.status },
      }
    }
    const payload = await response.json() as { data?: Array<{ id?: string }> }
    const count = Array.isArray(payload.data) ? payload.data.length : 0
    return {
      configured: true,
      ok: count > 0,
      detail: count > 0 ? `Authenticated; ${count} models available.` : "Authenticated, but 0 models available (add AI Gateway credits in Neon Billing).",
      meta: { baseUrl: env.aiGatewayBaseUrl, status: response.status, modelCount: count },
    }
  } catch (error) {
    return { configured: true, ok: false, detail: error instanceof Error ? error.message : "AI Gateway check failed." }
  }
}

async function sealCoverageQuery(env: ReturnType<typeof neonEnv>) {
  if (!env.realtimeUrl || !env.realtimeSecret || !env.databaseUrl) {
    throw new Error("NEON_REALTIME_URL, NEON_REALTIME_SECRET, or DATABASE_URL is not set.")
  }
  const realtime = createRealtime({
    secret: env.realtimeSecret,
    db: databaseName(env.databaseUrl),
  })
  const query = rawSql<{ report_type: string; covered_through: string | null }>(
    "SELECT report_type, covered_through::text AS covered_through FROM report_coverage ORDER BY report_type",
    [],
  )
  const sealedQuery = await realtime.seal({ query })
  return { url: env.realtimeUrl, sealedQuery }
}

async function checkRealtime(env: ReturnType<typeof neonEnv>): Promise<ServiceCheck> {
  if (!env.realtimeUrl || !env.realtimeSecret || !env.databaseUrl) {
    return { configured: false, ok: false, detail: "NEON_REALTIME_URL, NEON_REALTIME_SECRET, or DATABASE_URL is not set." }
  }
  try {
    const sealed = await sealCoverageQuery(env)
    return {
      configured: true,
      ok: Boolean(sealed.sealedQuery),
      detail: "Realtime endpoint configured and server query sealing succeeded.",
      meta: { url: sealed.url, db: databaseName(env.databaseUrl) },
    }
  } catch (error) {
    return { configured: true, ok: false, detail: error instanceof Error ? error.message : "Realtime seal failed." }
  }
}

function attach(server: { middlewares: Connect.Server }) {
  server.middlewares.use("/__ob/api", (request, response) => {
    if (process.env.OB_DEMO_ONLY === "1" || process.env.OB_WORKSPACE_FILE) {
      send(response, 200, { mode: "demo" })
      return
    }
    if (!isLoopback(request)) {
      send(response, 403, { error: "API is available on loopback only in local dev mode." })
      return
    }
    const env = neonEnv()
    void handleNeonApi(request, response, request.url ?? "/", {
      databaseUrl: env.databaseUrl,
      readWorkbook: readWorkbookWorker,
    })
  })
  server.middlewares.use("/__ob/neon", (request, response) => {
    if (process.env.OB_DEMO_ONLY === "1") {
      send(response, 200, { mode: "demo", configured: false })
      return
    }
    if (!isLoopback(request)) {
      send(response, 403, { error: "Neon services endpoint is available on loopback only." })
      return
    }
    const env = neonEnv()
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname

    void (async () => {
      if (request.method === "GET" && path === "/status") {
        const [postgres, auth, functions, aiGateway, realtime] = await Promise.all([
          checkPostgres(env),
          checkAuth(env),
          checkFunctions(env),
          checkAiGateway(env),
          checkRealtime(env),
        ])
        send(response, 200, {
          branch: env.branch || null,
          branchId: env.branchId || null,
          services: { postgres, auth, functions, aiGateway, realtime },
        })
        return
      }
      if (request.method === "GET" && path === "/health/postgres") {
        const result = await checkPostgres(env)
        send(response, result.ok ? 200 : 503, result)
        return
      }
      if (request.method === "GET" && path === "/health/auth") {
        const result = await checkAuth(env)
        send(response, result.ok ? 200 : 503, result)
        return
      }
      if (request.method === "GET" && path === "/auth/config") {
        if (!env.authBaseUrl) { send(response, 503, { error: "NEON_AUTH_BASE_URL is not set." }); return }
        send(response, 200, { baseUrl: env.authBaseUrl })
        return
      }
      if (request.method === "GET" && path === "/health/functions") {
        const result = await checkFunctions(env)
        send(response, result.ok ? 200 : 503, result)
        return
      }
      if (request.method === "GET" && path === "/health/ai-gateway") {
        const result = await checkAiGateway(env)
        send(response, result.ok ? 200 : 503, result)
        return
      }
      if (request.method === "POST" && path === "/ai/chat") {
        if (!env.aiGatewayBaseUrl || !env.aiGatewayToken) {
          send(response, 503, { error: "Neon AI Gateway is not configured." })
          return
        }
        const parsed = chatSchema.safeParse(await readJson(request))
        if (!parsed.success) { send(response, 400, { error: parsed.error.issues[0].message }); return }
        const upstream = await fetch(`${env.aiGatewayBaseUrl}/v1/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${env.aiGatewayToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
          signal: AbortSignal.timeout(30_000),
        })
        const text = await upstream.text()
        response.statusCode = upstream.status
        response.setHeader("Content-Type", "application/json; charset=utf-8")
        response.setHeader("Cache-Control", "no-store")
        response.end(text)
        return
      }
      if (request.method === "POST" && path === "/realtime/seal") {
        send(response, 200, await sealCoverageQuery(env))
        return
      }
      send(response, 404, { error: "Unknown Neon endpoint." })
    })().catch(error => {
      send(response, 500, { error: error instanceof Error ? error.message : "Neon service error." })
    })
  })
}

export function neonPlugin(): Plugin {
  return {
    name: "ob-neon-services",
    configureServer: attach,
    configurePreviewServer: attach,
  }
}
