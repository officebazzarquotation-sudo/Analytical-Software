import { createHash, randomUUID } from "node:crypto"
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { Worker } from "node:worker_threads"
import { URL } from "node:url"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Connect, Plugin } from "vite"
import { z } from "zod"
import { createLocalRepository, STORAGE_KEY } from "./src/repositories/mock/local-repository"
import { applyWorkbook, planWorkbook } from "./src/services/workbook-import"
import { applyImportDeletion, planImportDeletion } from "./src/services/import-deletion"
import type { WorkbookSheet } from "./src/services/workbook-types"
import { businessToday } from "./src/domain/dates"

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
  try {
    writeFileSync(pending, contents, { encoding: "utf8", flag: "wx", mode: 0o600, flush: true })
    renameSync(pending, file)
  }
  finally { if (existsSync(pending)) unlinkSync(pending) }
}

async function readRequest(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new Error("The workspace request is too large.")
    chunks.push(chunk)
  }
  return z.object({ action: z.string(), args: z.array(z.unknown()) }).parse(
    JSON.parse(Buffer.concat(chunks).toString("utf8")),
  )
}

function readWorkbook(base64: string): Promise<WorkbookSheet[]> {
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

type OpenWorkbook = { file: string; expires: number; sheets: WorkbookSheet[];
  plan?: ReturnType<typeof planWorkbook>; revision?: string }
const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex")

function send(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader("Content-Type", "application/json; charset=utf-8")
  response.setHeader("Cache-Control", "no-store")
  response.end(JSON.stringify(body))
}

function attach(server: { middlewares: Connect.Server }) {
  const workbooks = new Map<string, OpenWorkbook>()
  let reading = false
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
    const storage = {
      getItem: () => readFileSync(file, "utf8"),
      setItem: (_key: string, value: string) => replaceFile(file, value),
    }
    const repository = createLocalRepository(storage, undefined, "live")
    const workbookRoute = request.url === "/workbook"
    void readRequest(request, workbookRoute ? 32 * 1024 * 1024 + 1024 : 32768).then(async ({ action, args }) => {
      const identifier = z.string().min(1)
      if (workbookRoute) {
        for (const [token, entry] of workbooks) if (entry.expires < Date.now()) workbooks.delete(token)
        if (action === "openWorkbook") {
          if (reading || workbooks.size >= 4) throw new Error("Another workbook is open or loading. Remove it or wait and try again.")
          const base64 = z.string().min(8).max(32 * 1024 * 1024).parse(args[0])
          reading = true
          try {
            const sheets = await readWorkbook(base64)
            const token = randomUUID()
            workbooks.set(token, { file, sheets, expires: Date.now() + 15 * 60_000 })
            return { token, sheets: sheets.map(sheet => sheet.name) }
          } finally { reading = false }
        }
        const token = z.uuid().parse(args[0])
        const opened = workbooks.get(token)
        if (!opened || opened.file !== file) {
          if (action === "closeWorkbook") return null
          throw new Error("The workbook session expired. Browse for the file again.")
        }
        if (action === "closeWorkbook") { workbooks.delete(token); return null }
        if (action === "previewWorkbook") {
          opened.plan = undefined
          const type = z.enum(["invoice", "items"]).parse(args[1])
          const selected = new Set(z.array(identifier).min(1).max(100).parse(args[2]))
          const sheets = opened.sheets.filter(sheet => selected.has(sheet.name))
          if (sheets.length !== selected.size) throw new Error("Select worksheets from the opened workbook.")
          const raw = storage.getItem()
          const current = await createLocalRepository({ ...storage, getItem: () => raw }, undefined, "live").load()
          const plan = planWorkbook(current, sheets, type, businessToday())
          opened.plan = plan
          opened.revision = revisionOf(raw)
          opened.expires = Date.now() + 15 * 60_000
          return plan.preview
        }
        if (action === "confirmWorkbook") {
          const previewId = z.string().parse(args[1])
          if (!opened.plan || opened.plan.preview.token !== previewId) throw new Error("Validate and preview this workbook again before saving.")
          const raw = storage.getItem()
          if (opened.revision !== revisionOf(raw)) throw new Error("The local workspace changed. Validate again before confirming.")
          const next = applyWorkbook(JSON.parse(raw), opened.plan, new Date().toISOString())
          storage.setItem(STORAGE_KEY, JSON.stringify(next))
          workbooks.delete(token)
          return next
        }
        throw new Error("This workbook action is unavailable.")
      }
      switch (action) {
        case "previewImportDeletion":
        case "confirmImportDeletion": {
          const id = identifier.parse(args[0])
          const raw = storage.getItem()
          const revision = revisionOf(id + "\n" + raw)
          if (action === "confirmImportDeletion" && revision !== identifier.parse(args[1]))
            throw new Error("The workspace changed. Reopen the deletion preview before confirming.")
          const current = await createLocalRepository({ ...storage, getItem: () => raw }, undefined, "live").load()
          const plan = planImportDeletion(current, id)
          if (action === "previewImportDeletion") return { ...plan.preview, revision }
          const backup = basename(file) + ".before-delete-" + randomUUID() + ".bak"
          const next = JSON.stringify(applyImportDeletion(JSON.parse(raw), plan, new Date().toISOString(), backup))
          try { replaceFile(join(dirname(file), backup), raw) }
          catch { throw new Error("The recovery backup could not be created. The import is still active.") }
          if (storage.getItem() !== raw) throw new Error("The workspace changed. Reopen the deletion preview before confirming.")
          try { storage.setItem(STORAGE_KEY, next) }
          catch { throw new Error("The deletion could not be saved. The import is still active and the recovery backup was kept.") }
          return JSON.parse(next)
        }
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
