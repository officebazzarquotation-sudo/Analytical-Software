import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { createDemoState } from "../../src/data/demo/seed"
import { invoiceColumns } from "../../src/domain/financial/invoices"
import type { DemoState } from "../../src/domain/types"
import { compactColumns, excel, fictionalParty, fictionalProduct, invoiceCells, itemColumns, reportIntro, serial } from "../workbook-fixtures"

const origin = "http://127.0.0.1:5175"
const worksheetUpload = (page: Page) => page.getByLabel("Select an Excel workbook")
const validate = (page: Page) => page.getByRole("button", { name: "Validate & Preview" }).click()
const confirm = (page: Page) => page.getByRole("button", { name: "Confirm Import" })
let directory: string
let workspace: string
let app: ChildProcess
let initial: DemoState

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "ob-excel-test-"))
  workspace = join(directory, "workspace.json")
  initial = { ...createDemoState(), mode: "live" }
  await writeFile(workspace, JSON.stringify(initial))
  app = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5175", "--strictPort"], {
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
  if (workspace) await rm(workspace, { force: true })
  if (directory) await rmdir(directory)
})

async function screenshot(page: Page, name: string) {
  const folder = process.env.OB_WORKBOOK_SCREENSHOTS
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: join(folder, name + ".png"), fullPage: true, animations: "disabled" })
}

test("previews, cancels, saves and reloads real XLSX and XLS reports without altering prior records", async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1440, height: 1040 })
  await page.goto(origin + "/import")
  await expect(page.getByRole("heading", { name: "Import New Report" })).toBeVisible()
  await screenshot(page, "import-data")

  const reordered = [...invoiceColumns].reverse()
  const invoiceBook = excel({
    "November register": [...reportIntro, reordered, invoiceCells(reordered, 42, serial("2026-11-15")), invoiceCells(reordered, "NOV-X44")],
    "Overlap register": [...reportIntro, compactColumns, invoiceCells(compactColumns, "NOV-X45"), invoiceCells(compactColumns, "NOV-X45"),
      invoiceCells(compactColumns, "NOV-X46", "31/11/2026")],
    "Read me": [["Fictional workbook documentation"]],
    "Empty": [],
  }, "xlsx")
  await worksheetUpload(page).setInputFiles({ name: "fictional-november-invoices.xlsx", mimeType: "application/octet-stream", buffer: invoiceBook })
  await expect(page.getByRole("checkbox", { name: "November register" })).toBeChecked()
  await screenshot(page, "excel-upload")
  await page.getByRole("checkbox", { name: "Empty" }).uncheck()
  await validate(page)
  await expect(page.getByRole("heading", { name: "Import Preview" })).toBeVisible()
  await expect(page.getByText("Read me: Required report headers were not found.")).toBeVisible()
  await expect(page.getByRole("cell", { name: "00042", exact: true })).toBeVisible()
  await screenshot(page, "import-preview")
  await page.getByRole("button", { name: "View Details", exact: true }).click()
  await expect(page.getByRole("dialog").getByRole("cell", { name: "Duplicate", exact: true })).toBeVisible()
  await expect(page.getByRole("dialog").getByRole("cell", { name: "Invalid", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  const before = await readFile(workspace, "utf8")
  expect(JSON.parse(before)).toEqual(initial)
  await validate(page)
  await expect(confirm(page)).toBeEnabled()

  if (process.platform === "win32") {
    const lock = spawn("powershell.exe", ["-NoProfile", "-Command",
      "$f = [IO.File]::Open($env:OB_LOCK_TEST_FILE,'Open','Read','Read'); try { Write-Output 'locked'; Start-Sleep -Seconds 60 } finally { $f.Dispose() }"],
    { env: { ...process.env, OB_LOCK_TEST_FILE: workspace }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
    try {
      const [message] = await once(lock.stdout!, "data")
      expect(String(message)).toContain("locked")
      await confirm(page).click()
      await expect(page.getByRole("alert")).toContainText("could not be read or saved")
      await expect(page.getByRole("heading", { name: "Import Result" })).toHaveCount(0)
      expect(await readFile(workspace, "utf8")).toBe(before)
    } finally {
      const stopped = once(lock, "exit")
      lock.kill()
      await stopped
    }
  }
  await confirm(page).click()
  await expect(page.getByText("3 records added · 2 excluded · Partially accepted.")).toBeVisible()
  await screenshot(page, "import-result")
  await page.getByRole("link", { name: "Sales Analysis", exact: true }).click()
  await page.getByRole("tab", { name: /Invoice/i }).click()
  await page.getByRole("searchbox", { name: "Search bill or PO number" }).fill("NOV-X44")
  await expect(page.getByText("NOV-X44", { exact: true })).toBeVisible()
  await page.goto(origin + "/import")
  await expect(page.getByRole("cell", { name: "Partially accepted", exact: true })).toBeVisible()
  await worksheetUpload(page).setInputFiles({ name: "fictional-november-invoices.xlsx", mimeType: "application/octet-stream", buffer: invoiceBook })
  await expect(page.getByRole("checkbox", { name: "November register" })).toBeChecked()
  await validate(page)
  await expect(confirm(page)).toBeDisabled()
  await page.getByRole("button", { name: "Remove selected file" }).click()

  await page.getByRole("combobox", { name: "Report Type", exact: true }).selectOption("items")
  const line = ["00042", "15/11/2026", "00042", fictionalProduct, "I", 2.75, 10.075, 27.71]
  const items = excel({ "November products": [...reportIntro, itemColumns, [fictionalParty], line, line,
    [null, null, null, "Sub Total", null, null, null, 55.42],
    ["UNKNOWN", "15/11/2026", "UNKNOWN", fictionalProduct, "I", 1, 10, 10]] }, "xls")
  const drop = await page.evaluateHandle(bytes => {
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(bytes)], "fictional-november-items.xls"))
    return data
  }, [...items])
  await page.locator(".drop-zone").dispatchEvent("drop", { dataTransfer: drop })
  await drop.dispose()
  await expect(page.getByRole("checkbox", { name: "November products" })).toBeChecked()
  await validate(page)
  await confirm(page).click()
  await expect(page.getByText("2 records added · 1 excluded · Partially accepted.")).toBeVisible()
  const saved = JSON.parse(await readFile(workspace, "utf8")) as DemoState
  expect(saved.followUps).toEqual(initial.followUps)
  expect(saved.customers.slice(0, initial.customers.length)).toEqual(initial.customers)
  expect(saved.invoices.slice(0, initial.invoices.length)).toEqual(initial.invoices)
  expect(saved.products.slice(0, initial.products.length)).toEqual(initial.products)
  expect(saved.coverage).toEqual(initial.coverage)
  expect(saved.invoiceItems.filter(item => item.invoiceBillNo === "00042").map(item => item.quantity)).toEqual([2.75, 2.75])
  expect(saved.imports).toHaveLength(2)
  await page.getByRole("link", { name: "Product Analysis", exact: true }).click()
  await page.getByRole("tab", { name: "Product-wise Analysis" }).click()
  await page.getByRole("searchbox", { name: "Search products" }).fill(fictionalProduct)
  await expect(page.getByRole("row").filter({ hasText: fictionalProduct })).toBeVisible()
  await page.goto(origin + "/import")
  await expect(page.getByRole("cell", { name: "Partially accepted", exact: true })).toHaveCount(2)
})

test("rejects invalid Excel and keeps a 12,000-row preview bounded", async ({ page }, info) => {
  test.setTimeout(60_000)
  await page.goto(origin + "/import")
  await worksheetUpload(page).setInputFiles({ name: "fictional-invalid.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("plain text") })
  await expect(page.getByRole("alert")).toContainText("valid XLS or XLSX")
  const rows = Array.from({ length: 12_000 }, (_, index) => invoiceCells(compactColumns, "PERF-" + index))
  const workbook = excel({ "Large register": [...reportIntro, compactColumns, ...rows] }, "xlsx")
  const before = await readFile(workspace, "utf8")
  const start = performance.now()
  await worksheetUpload(page).setInputFiles({ name: "fictional-large.xlsx", mimeType: "application/octet-stream", buffer: workbook })
  await expect(page.getByRole("checkbox", { name: "Large register" })).toBeChecked({ timeout: 25_000 })
  await validate(page)
  await expect(confirm(page)).toBeEnabled({ timeout: 15_000 })
  const seconds = ((performance.now() - start) / 1_000).toFixed(2)
  console.log(`12,000 invoices previewed in ${seconds}s (${workbook.length} bytes)`)
  info.annotations.push({ type: "performance", description: seconds + " seconds from upload through preview" })
  await expect(page.getByText("12000", { exact: true })).toHaveCount(2)
  const sample = page.getByRole("table", { name: "Sample eligible transactions" })
  expect(await sample.getByRole("row").count()).toBeLessThanOrEqual(16)
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  expect(await readFile(workspace, "utf8")).toBe(before)
})
