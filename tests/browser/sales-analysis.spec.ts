import { expect, test } from "@playwright/test"
import { readFile } from "node:fs/promises"
import { createDemoState } from "../../src/data/demo/seed"
import { calculateAmounts, inr } from "../../src/domain/financial/invoices"

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-07T06:00:00Z"))
})

test("reconciles Dashboard, months and groups; verifies all amounts and comparisons", async ({ page }) => {
  await page.goto("/")
  const dashboard = await Promise.all(["gross", "gst", "net", "invoiceCount", "customerCount"].map(key =>
    page.locator('[data-metric="' + key + '"]').innerText()))
  await page.getByRole("link", { name: "View Sales Analysis" }).click()
  for (const [index, key] of ["gross", "gst", "net", "invoiceCount", "customerCount"].entries()) {
    await expect(page.locator('[data-sales-metric="' + key + '"]')).toHaveText(dashboard[index])
  }
  const monthly = page.getByRole("table", { name: "Monthly sales", exact: true })
  await expect(monthly.locator("tfoot td").last()).toHaveText(dashboard[4])
  const amount = page.getByRole("combobox", { name: "Amount type" })
  const comparison = page.getByRole("combobox", { name: "Monthly comparison" })
  await comparison.selectOption("month")
  const fixture = createDemoState().invoices
  const sum = (month: string, key: "gross" | "gst" | "net") => fixture
    .filter(invoice => invoice.source.billDate.startsWith(month))
    .reduce((total, invoice) => total + calculateAmounts(invoice.source)[key], 0)
  for (const key of ["gross", "gst", "net"] as const) {
    await amount.selectOption(key)
    const row = monthly.getByRole("row", { name: /November 2026/ })
    await expect(row.locator("td").nth(6)).toHaveText(inr(sum("2026-11", key)))
    await expect(row.locator("td").nth(7)).toHaveText(inr(sum("2026-10", key)))
    await expect(row.locator("td").nth(8)).toHaveText(inr(sum("2026-11", key) - sum("2026-10", key)))
  }
  const grabCsv = async (button = "Export CSV") => {
    const download = page.waitForEvent("download")
    await page.getByRole("button", { name: button, exact: true }).click()
    return readFile((await (await download).path())!, "utf8")
  }
  const monthlyCsv = await grabCsv()
  expect(monthlyCsv).toContain('"November 2026","' + sum("2026-11", "gross") / 100 + '"')
  expect(monthlyCsv).toContain('"Previous Period Amount"')
  await comparison.selectOption("year")
  await expect(monthly.getByRole("row", { name: /November 2026/ })).toContainText("Prior interval lacks complete coverage")
  await expect(monthly.getByRole("row", { name: /January 2027/ })).toContainText("Future")
  await page.getByRole("tab", { name: "Group-wise Sales" }).click()
  const group = page.getByRole("table", { name: "Group-wise sales" })
  for (const [i, total] of dashboard.entries()) await expect(group.locator("tfoot td").nth(i)).toHaveText(total)
  await expect(group.locator("tfoot td").last()).toHaveText("100%")
  expect(await grabCsv("Export monthly group CSV")).toContain('"Customer Group","April 2026 (INR)"')
  await group.getByRole("button", { name: "A–D", exact: true }).click()
  await expect(page.getByRole("tab", { name: "Customer-wise Sales" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("combobox", { name: "Customer group" })).toHaveValue("A–D")
  await expect(page.getByRole("columnheader", { name: "Total Net" })).toBeVisible()
  await page.getByRole("searchbox", { name: "Search customers" }).fill("Asterfen")
  const customersCsv = await grabCsv()
  expect(customersCsv).toContain('"Customer Name","Total Net (INR)"')
  expect(customersCsv).toContain('"Asterfen Trading"')
  expect(customersCsv.split("\r\n")).toHaveLength(3)
})

test("matches invoice searches, details and CSV to the full filtered dataset", async ({ page }) => {
  await page.goto("/sales?tab=invoices")
  const table = page.getByRole("table", { name: "Invoice register" })
  const totals = await table.locator("tfoot").textContent() ?? ""
  await page.getByRole("button", { name: "Next page" }).click()
  await expect(table.locator("tfoot")).toHaveText(totals)
  await page.getByRole("combobox", { name: "Amount type" }).selectOption("gst")
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export CSV", exact: true }).click()
  const file = await download
  const csv = await readFile((await file.path())!, "utf8")
  expect(csv.split("\r\n")).toHaveLength(Number((await page.locator('[data-sales-metric="invoiceCount"]').innerText()).replaceAll(",", "")) + 1)
  expect(csv.split("\r\n")[0]).toContain('"Customer Name","GST Amount (INR)"')
  expect(csv).not.toContain("₹")

  const bill = "DEMO-1001"
  await page.getByRole("searchbox", { name: "Search bill or PO number" }).fill("PO-" + bill)
  await expect(table.locator("tbody tr")).toHaveCount(1)
  await page.getByRole("searchbox", { name: "Search customers" }).fill("Asterfen")
  await table.getByRole("button", { name: bill, exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Calculated GST Amount")
  await expect(dialog.getByRole("link").first()).toHaveAttribute("href", /\/products\//)
  await page.keyboard.press("Escape")
  await page.getByRole("searchbox", { name: "Search bill or PO number" }).fill(bill)
  await expect(table.locator("tbody tr")).toHaveCount(1)
  const filteredDownload = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export CSV", exact: true }).click()
  const filteredCsv = await readFile((await (await filteredDownload).path())!, "utf8")
  expect(filteredCsv.split("\r\n")).toHaveLength(2)
  expect(filteredCsv).toContain('"PO-DEMO-1001"')
  await page.getByRole("button", { name: "Clear Filters" }).click()
  await expect(page.getByRole("tab", { name: "Invoice Register" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("searchbox", { name: "Search bill or PO number" })).toHaveValue("")
})

test("opens the selected month and contains matrix overflow on office and tablet screens", async ({ page }) => {
  await page.goto("/sales")
  await page.getByRole("button", { name: "November 2026", exact: true }).click()
  await expect(page.getByRole("tab", { name: "Invoice Register" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("combobox", { name: "Month", exact: true })).toHaveValue("2026-11")
  await page.getByRole("button", { name: "Clear Filters" }).click()
  await page.getByRole("tab", { name: "Customer-wise Sales" }).click()
  const region = page.getByRole("region", { name: "Customer-wise sales" })
  const customer = region.getByRole("columnheader", { name: "Customer Name" })
  for (const [width, height] of [[1920, 1080], [1366, 768], [1280, 720], [820, 820]]) {
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const left = await customer.evaluate(cell => cell.getBoundingClientRect().left)
    await region.evaluate(element => { element.scrollLeft = element.scrollWidth })
    expect(await customer.evaluate(cell => cell.getBoundingClientRect().left)).toBeCloseTo(left, 0)
    await region.evaluate(element => { element.scrollLeft = 0 })
  }
  for (const tab of ["Monthly Sales", "Group-wise Sales", "Invoice Register"]) {
    await page.getByRole("tab", { name: tab }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820)
  }
})
