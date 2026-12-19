import { randomUUID } from "node:crypto"
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Connect, Plugin } from "vite"
import { z } from "zod"
import { createLocalRepository } from "./src/repositories/mock/local-repository"

const textList = z.array(z.string())
const mobileEdit = z.object({ before: textList, after: textList })
const settings = z.object({
  companyName: z.string().trim().min(1).max(60),
  financialYear: z.number().int(),
  amountType: z.enum(["gross", "gst", "net"]),
  dateFormat: z.enum(["DD/MM/YYYY", "DD MMM YYYY", "YYYY-MM-DD"]),
  theme: z.enum(["light", "dark"]),
})

function workspaceFile() {
  if (process.env.OB_DEMO_ONLY === "1") return undefined
  const local = process.env.LOCALAPPDATA
  return process.env.OB_WORKSPACE_FILE || (local ? join(local, "OB Analytical Software", "workspace.json") : undefined)
}

function replaceFile(file: string, contents: string) {
  const pending = file + "." + randomUUID() + ".tmp"
  writeFileSync(pending, contents, { encoding: "utf8", flag: "wx" })
  try { renameSync(pending, file) }
  finally { if (existsSync(pending)) unlinkSync(pending) }
}

async function readRequest(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 32768) throw new Error("The workspace request is too large.")
    chunks.push(chunk)
  }
  return z.object({ action: z.string(), args: z.array(z.unknown()) }).parse(
    JSON.parse(Buffer.concat(chunks).toString("utf8")),
  )
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  response.setHeader("Cache-Control", "no-store")
  response.end(JSON.stringify(body))
}

function attach(server: { middlewares: Connect.Server }) {
  server.middlewares.use("/__ob/local-workspace", (request, response) => {
    const file = workspaceFile()
    if (!file || !existsSync(file)) {
      send(response, 200, { mode: "demo" })
      return
    }
    const host = request.headers.host ?? ""
    const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
    const loopbackAddress = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "")
    const origin = request.headers.origin
    if (!loopbackHost || !loopbackAddress || (origin && origin !== "http://" + host) || request.headers["sec-fetch-site"] === "cross-site") {
      send(response, 403, { error: "The workspace can only be accessed from this computer." })
      return
    }
    if (request.method !== "POST" || request.headers["content-type"] !== "application/json") {
      send(response, 405, { error: "A local workspace request is required." })
      return
    }
    const repository = createLocalRepository({
      getItem: () => readFileSync(file, "utf8"),
      setItem: (_, value) => replaceFile(file, value),
    }, undefined, "live")
    void readRequest(request).then(async ({ action, args }) => {
      const identifier = z.string().min(1)
      switch (action) {
        case "load": return repository.load()
        case "saveSettings": return repository.saveSettings(settings.parse(args[0]))
        case "markNotificationsRead": return repository.markNotificationsRead(textList.parse(args[0]))
        case "saveCustomerMobiles": return repository.saveCustomerMobiles(identifier.parse(args[0]), mobileEdit.parse(args[1]))
        case "saveProduct": {
          const nature = z.enum(["Recurring Consumable", "Usage-Based Consumable", "Recurring Service", "Replacement-Based",
            "Durable", "Requirement-Based", "Unclassified"])
          return repository.saveProduct(identifier.parse(args[0]), identifier.parse(args[1]), nature.parse(args[2]))
        }
        case "saveFollowUp": {
          const [id, purchaseDate, form, reasons, mobiles, submission] = args
          return repository.saveFollowUp(identifier.parse(id), z.string().nullable().parse(purchaseDate),
            form as Parameters<typeof repository.saveFollowUp>[2],
            textList.nullish().parse(reasons) ?? undefined, mobileEdit.nullish().parse(mobiles) ?? undefined,
            identifier.nullish().parse(submission) ?? undefined)
        }
        default: throw new Error("This action is unavailable in the local workspace.")
      }
    }).then(value => send(response, 200, value)).catch(error => {
      const message = error instanceof z.ZodError ? "The workspace request contains invalid fields." :
        error instanceof Error && !("code" in error) ? error.message : "The workspace could not be read or saved."
      send(response, 400, { error: message })
    })
  })
}

export function localWorkspacePlugin(): Plugin {
  return { name: "ob-local-workspace", configureServer: attach, configurePreviewServer: attach }
}
