import { URL } from "node:url"
import type { IncomingMessage, ServerResponse } from "node:http"
import { handleNeonApi } from "./neon-api"

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  const parsed = new URL(request.url ?? "/api/index", "https://localhost")
  const routed = parsed.searchParams.get("path")
  const path = routed
    ? (routed.startsWith("/") ? routed : "/" + routed)
    : parsed.pathname.replace(/^\/(?:__ob\/)?api(?:\/index)?(?=\/|$)/, "") || "/"
  await handleNeonApi(request, response, path, {
    databaseUrl: process.env.DATABASE_URL ?? "",
    geminiApiKey: process.env.GEMINI_API_KEY ?? "",
    geminiStaffApiKey: process.env.GEMINI_API_KEY_2 ?? "",
    geminiStaffFallbackApiKey: process.env.GEMINI_API_KEY_3 ?? "",
  })
}
