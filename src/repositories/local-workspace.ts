import type { DemoState } from "../domain/types"
import type { DemoRepository } from "./demo-repository"
import { STORAGE_KEY } from "./mock/local-repository"

const liveMarker = "ob-analytical-software:local-workspace"
const unavailable = async (): Promise<never> => { throw new Error("This action is not available in the local workspace.") }

async function request(action: string, args: unknown[]) {
  return fetch("/__ob/local-workspace", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }), cache: "no-store",
  })
}

async function readResponse(response: Response) {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("The local workspace returned an unexpected response.")
  }
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? "The local workspace could not be opened.")
  return result
}

function checkWorkspace(result: DemoState): DemoState {
  if (result.mode !== "live" || !Array.isArray(result.customers) || !Array.isArray(result.invoices)) {
    throw new Error("The local workspace snapshot is incomplete.")
  }
  return result
}

const call = async (action: string, args: unknown[]) => checkWorkspace(await readResponse(await request(action, args)))

const liveRepository: DemoRepository = {
  load: () => call("load", []),
  saveFollowUp: (...args) => call("saveFollowUp", args),
  saveCustomerMobiles: (...args) => call("saveCustomerMobiles", args),
  saveProduct: (...args) => call("saveProduct", args),
  saveSettings: (...args) => call("saveSettings", args),
  markNotificationsRead: (...args) => call("markNotificationsRead", args),
  previewImport: unavailable,
  confirmImport: unavailable,
  reset: unavailable,
}

export async function openWorkspace(demo: DemoRepository) {
  const response = await request("load", [])
  const previousLive = localStorage.getItem(liveMarker)
  if ([404, 405].includes(response.status) && !previousLive) return { repository: demo, state: await demo.load() }
  const result = await readResponse(response)
  if (result.mode === "demo" && !previousLive) return { repository: demo, state: await demo.load() }
  const state = checkWorkspace(result)
  localStorage.setItem(liveMarker, "true")
  localStorage.removeItem(STORAGE_KEY)
  return { repository: liveRepository, state }
}
