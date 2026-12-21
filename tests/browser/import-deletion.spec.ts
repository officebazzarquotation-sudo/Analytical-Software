import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import type { DemoState } from "../../src/domain/types"
import { deletionFixture, testBills } from "../import-deletion-fixture"

const origin = "http://127.0.0.1:5176"
const fixture = deletionFixture()
let directory: string
let workspace: string
let app: ChildProcess

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "ob-delete-test-"))
  workspace = join(directory, "workspace.json")
  await writeFile(workspace, JSON.stringify(fixture.state))
  app = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5176", "--strictPort"], {
    env: { ...process.env, OB_WORKSPACE_FILE: workspace, OB_DEMO_ONLY: "0" }, stdio: "ignore",
  })
  await expect.poll(async () => {
    if (app.exitCode !== null) throw new Error("The fictional workspace server failed to start.")
    try {
      const response = await fetch(origin + "/__ob/local-workspace", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "load", args: [] }),
      })
      return response.ok && (await response.json()).mode
    } catch { return null }
  }, { timeout: 20_000 }).toBe("live")
})

test.afterAll(async () => {
  if (app && app.exitCode === null) {
    const stopped = once(app, "exit")
    app.kill()
    await stopped
  }
  if (directory) {
    for (const file of await readdir(directory)) {
      if (/^workspace\.json(?:\.before-delete-[0-9a-f-]+\.bak)?$/.test(file)) await rm(join(directory, file))
    }
    await rmdir(directory)
  }
})

async function capture(page: Page, name: string) {
  const folder = process.env.OB_DELETE_IMPORT_SCREENSHOTS
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: join(folder, name + ".png"), fullPage: true, animations: "disabled" })
}

test("reverses item and invoice batches, preserves overlap, and keeps a recoverable audit after reload", async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1440, height: 1220 })
  await page.goto(origin + "/import")
  const table = page.getByRole("table", { name: "Import history", exact: true })
  const row = (name: string) => table.getByRole("row").filter({ hasText: name })
  const dialog = page.getByRole("dialog")
  const cancel = dialog.getByRole("button", { name: "Cancel" })
  const confirm = dialog.getByRole("button", { name: "Delete Import", exact: true })
  const open = (name: string) => row(name).getByRole("button", { name: "Delete Import", exact: true }).click()
  await expect(table.getByRole("columnheader", { name: "Actions" })).toBeVisible()
  await expect(row("First November report").getByRole("button", { name: "Delete Import" })).toHaveAttribute("title", "Delete Import")
  await capture(page, "import-history-actions")

  const initial = await readFile(workspace, "utf8")
  await open("Earlier fictional invoice report")
  await expect(dialog.getByRole("alert")).toContainText("record-level provenance")
  await expect(confirm).toBeDisabled()
  await cancel.click()
  await open("First November report")
  await expect(dialog.getByRole("alert")).toContainText("Saved item lines depend on these invoices")
  await expect(confirm).toBeDisabled()
  await cancel.click()
  await open("Items for selected invoice")
  await expect(confirm).toBeEnabled()
  await cancel.click()
  expect(await readFile(workspace, "utf8")).toBe(initial)
  expect(await readdir(directory)).toEqual(["workspace.json"])

  await open("Items for selected invoice")
  await expect(confirm).toBeEnabled()
  if (process.platform === "win32") {
    const lock = spawn("powershell.exe", ["-NoProfile", "-Command",
      "$f = [IO.File]::Open($env:OB_LOCK_TEST_FILE,'Open','Read','Read'); try { Write-Output 'locked'; Start-Sleep -Seconds 60 } finally { $f.Dispose() }"],
    { env: { ...process.env, OB_LOCK_TEST_FILE: workspace }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
    try {
      const [message] = await once(lock.stdout!, "data")
      expect(String(message)).toContain("locked")
      await confirm.click()
      await expect(dialog.getByRole("alert")).toContainText("The deletion could not be saved")
      expect(await readFile(workspace, "utf8")).toBe(initial)
      const backup = (await readdir(directory)).find(file => file.endsWith(".bak"))!
      expect(await readFile(join(directory, backup), "utf8")).toBe(initial)
    } finally {
      const stopped = once(lock, "exit")
      lock.kill()
      await stopped
    }
  }
  await confirm.click()
  await expect(row("Items for selected invoice")).toHaveCount(0)
  const afterItems = await readFile(workspace, "utf8")
  const itemState = JSON.parse(afterItems) as DemoState
  expect(itemState.coverage.items).toBe("2026-11-14")
  expect(await readFile(join(directory, itemState.deletedImports![0].backup), "utf8")).toBe(initial)

  await open("First November report")
  await expect(confirm).toBeEnabled()
  await expect(dialog.getByText("Shared records preserved", { exact: true })).toBeVisible()
  await capture(page, "delete-import-confirmation")
  await writeFile(workspace, afterItems + "\n")
  await confirm.click()
  await expect(dialog.getByRole("alert")).toContainText("The workspace changed")
  expect(await readFile(workspace, "utf8")).toBe(afterItems + "\n")
  await cancel.click()
  await open("First November report")
  await confirm.click()
  await expect(page.getByText("Import deleted. Removed 1 record and preserved 1 shared or dependent record.")).toBeVisible()
  await expect(row("First November report")).toHaveCount(0)
  await expect(row("Second November report")).toBeVisible()
  const saved = JSON.parse(await readFile(workspace, "utf8")) as DemoState
  expect(saved.followUps).toEqual(fixture.state.followUps)
  expect(saved.customers).toEqual(fixture.state.customers)
  expect(saved.products).toEqual(fixture.state.products)
  expect(saved.coverage).toEqual({ invoice: "2026-11-14", items: "2026-11-14" })
  expect(await readFile(join(directory, saved.deletedImports![0].backup), "utf8")).toBe(afterItems + "\n")

  await page.getByRole("link", { name: "Sales Analysis", exact: true }).click()
  await page.getByRole("tab", { name: "Invoice Register" }).click()
  const search = page.getByRole("searchbox", { name: "Search bill or PO number" })
  await search.fill(testBills.removed)
  await expect(page.getByRole("button", { name: testBills.removed, exact: true })).toHaveCount(0)
  await search.fill(testBills.shared)
  await expect(page.getByRole("button", { name: testBills.shared, exact: true })).toBeVisible()

  await page.goto(origin + "/import")
  await expect(row("First November report")).toHaveCount(0)
  await page.getByRole("combobox", { name: "History status" }).selectOption("deleted")
  await expect(table.getByRole("cell", { name: "Deleted", exact: true })).toHaveCount(2)
  await capture(page, "deleted-import-history")
  await row("First November report").getByRole("button", { name: "View details" }).click()
  await expect(dialog.getByText("Deleted at (IST)")).toBeVisible()
  await expect(dialog.getByText(saved.deletedImports![0].backup)).toBeVisible()
})
