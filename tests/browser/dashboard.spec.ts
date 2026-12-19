import { recordContact } from "./record-contact"
import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-07T06:00:00Z"))
  await page.goto("/")
})

test("shows coverage and keeps historical activity independent of reporting filters", async ({ page }) => {
  await expect(page.getByLabel("Dashboard chart amount")).toHaveValue("gross")
  await expect(page.getByText("Invoice coverage through 07/12/2026", { exact: true })).toBeVisible()
  await expect(page.getByText("No confirmed value: Jan, Feb, Mar")).toBeVisible()
  await expect(page.getByText("Most recent successful import: None recorded")).toBeVisible()
  const activity = await page.locator(".dashboard-activity").innerText()
  await page.getByRole("combobox", { name: "Month", exact: true }).selectOption("2027-01")
  await expect(page.locator('[data-metric="productsSold"]')).toHaveText("0")
  await expect(page.locator('[data-metric="invoiceCount"]')).toHaveText("0")
  expect(await page.locator(".dashboard-activity").innerText()).toBe(activity)
  await page.getByRole("button", { name: "Clear Filters" }).click()
  await expect(page.locator('[data-metric="productsSold"]')).not.toHaveText("0")
  await page.getByRole("link", { name: /^Active Customers/ }).click()
  await expect(page).toHaveURL(/customers\?status=active/)
})

test("updates the live queue and scheduled count from the Dashboard", async ({ page }) => {
  const active = page.locator('[data-queue="to-contact"], [data-queue="in-progress"], [data-queue="quotation-order"]')
  const scheduled = page.locator('[data-queue="scheduled"]')
  await expect(active).toHaveCount(3)
  const immediateCount = async () => (await active.allTextContents()).reduce((sum, count) => sum + Number(count), 0)
  const pendingBefore = await immediateCount()
  const scheduledBefore = Number(await scheduled.innerText())
  const table = page.getByRole("table", { name: "Immediate follow-ups" })
  await expect(table.getByRole("row")).toHaveCount(6)
  const first = table.locator("tbody tr").first()
  const name = await first.getByRole("link").innerText()
  await first.getByRole("button", { name: "Update Follow-up" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("combobox", { name: "Status", exact: true }).selectOption("Scheduled")
  await dialog.getByLabel("Next Follow-up Date").fill("2026-12-10")
  await recordContact(dialog)
  await dialog.getByRole("button", { name: "Save follow-up" }).click()
  await expect.poll(immediateCount).toBe(pendingBefore - 1)
  await expect(scheduled).toHaveText(String(scheduledBefore + 1))
  await expect(table.getByRole("link", { name, exact: true })).toHaveCount(0)
  await page.getByRole("link", { name: "View Follow-up Report" }).click()
  await expect(page.getByRole("tab", { name: /^To Contact/ })).toHaveAttribute("aria-selected", "true")
})

test("keeps the Dashboard within office and tablet viewports", async ({ page }) => {
  for (const [width, height] of [[1920, 1080], [1366, 768], [1280, 720], [820, 820]]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole("heading", { name: "Products Sold" })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})
