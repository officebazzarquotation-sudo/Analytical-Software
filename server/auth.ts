import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { NeonQueryFunction } from "@neondatabase/serverless"

export type UserRole = "owner" | "staff"

export interface SessionUser {
  id: string
  name: string
  email: string
  role: UserRole
  active: boolean
  theme?: "light" | "dark"
}

export const SESSION_COOKIE = "ob_session"
const SESSION_TTL_DAYS = 7

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex")
  const derived = scryptSync(password, salt, 64).toString("hex")
  return `scrypt$${salt}$${derived}`
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false
  const parts = stored.split("$")
  if (parts.length !== 3 || parts[0] !== "scrypt") return false
  const [, salt, hashHex] = parts
  try {
    const expected = Buffer.from(hashHex, "hex")
    const actual = scryptSync(password, salt, expected.length)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {}
  const cookies: Record<string, string> = {}
  for (const part of header.split(";")) {
    const idx = part.indexOf("=")
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    cookies[key] = decodeURIComponent(value)
  }
  return cookies
}

function isHttps(request: IncomingMessage): boolean {
  const proto = request.headers["x-forwarded-proto"]
  if (typeof proto === "string") return proto.split(",")[0].trim() === "https"
  return Boolean((request.socket as { encrypted?: boolean }).encrypted)
}

export function setSessionCookie(response: ServerResponse, request: IncomingMessage, token: string) {
  const maxAge = SESSION_TTL_DAYS * 86_400
  const secure = isHttps(request) || process.env.VERCEL === "1" ? "; Secure" : ""
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`)
}

export function clearSessionCookie(response: ServerResponse, request: IncomingMessage) {
  const secure = isHttps(request) || process.env.VERCEL === "1" ? "; Secure" : ""
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`)
}

export async function createSession(
  sql: NeonQueryFunction<false, false>,
  userId: string,
  userAgent: string,
): Promise<string> {
  const token = randomBytes(32).toString("base64url")
  const tokenHash = hashToken(token)
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000).toISOString()
  await sql.query(
    `INSERT INTO user_sessions (token_hash, user_id, user_agent, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [tokenHash, userId, userAgent.slice(0, 240), expiresAt],
  )
  return token
}

export async function getSessionUser(
  sql: NeonQueryFunction<false, false>,
  request: IncomingMessage,
): Promise<SessionUser | null> {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE]
  if (!token) return null
  const tokenHash = hashToken(token)
  const rows = await sql.query(
    `SELECT u.id, u.name, u.email, u.role, u.active, u.theme_preference
       FROM user_sessions s
       JOIN app_users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.expires_at > now()
        AND u.active = true
      LIMIT 1`,
    [tokenHash],
  )
  const row = rows[0] as { id: string; name: string; email: string; role: UserRole; active: boolean; theme_preference?: "light" | "dark" | null } | undefined
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active,
    ...(row.theme_preference === "light" || row.theme_preference === "dark" ? { theme: row.theme_preference } : {}),
  }
}

export async function deleteSession(sql: NeonQueryFunction<false, false>, request: IncomingMessage): Promise<void> {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE]
  if (!token) return
  await sql.query(`DELETE FROM user_sessions WHERE token_hash = $1`, [hashToken(token)])
}

export async function countUsers(sql: NeonQueryFunction<false, false>): Promise<number> {
  const rows = await sql.query(`SELECT count(*)::int AS c FROM app_users`)
  return Number((rows[0] as { c: number } | undefined)?.c ?? 0)
}
