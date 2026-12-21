import type { IncomingMessage, ServerResponse } from "node:http"
import { handleNeonApi } from "../server/neon-api"

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  const rawUrl = request.url ?? "/api"
  const path = rawUrl.replace(/^\/api(?=\/|$|\?)/, "") || "/"
  await handleNeonApi(request, response, path, {
    databaseUrl: process.env.DATABASE_URL ?? "",
  })
}
