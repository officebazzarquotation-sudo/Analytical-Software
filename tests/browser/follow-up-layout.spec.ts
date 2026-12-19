import { recordContact } from "./record-contact"
import { expect, test } from "@playwright/test"

test("copies and updates customer mobile numbers through a follow-up", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.clock.setFixedTime(new Date("2026-12-07T06:00:00Z"))
  await page.goto("/follow-ups?customer=ob-1")
  await page.getByRole("button", { name: "Copy DEMO-01-A for Asterfen Trading" }).click()
  await expect(page.getByRole("status")).toContainText("Mobile number copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("DEMO-01-A")
  await page.getByRole("button", { name: "Update Follow-up" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Mobile Number").fill("invalid")
  await recordContact(dialog)
  await dialog.getByRole("button", { name: "Save follow-up" }).click()
  await expect(dialog.getByText(/Enter a mobile number/)).toBeVisible()
  await dialog.getByLabel("Mobile Number").fill("DEMO-01-B\nDEMO-01-C")
  await dialog.getByLabel("Remarks").fill("Updated demo contact details.")
  await recordContact(dialog)
  await dialog.getByRole("button", { name: "Save follow-up" }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await expect(page.getByRole("button", { name: /Copy DEMO-01-C/ })).toBeVisible()
  await expect(page.getByRole("button", { name: /Copy DEMO-01-A/ })).toHaveCount(0)
  await page.getByRole("link", { name: "Asterfen Trading" }).click()
  const contact = page.getByRole("region", { name: "Customer contact and activity" })
  await expect(contact.getByRole("button", { name: /Copy DEMO-01-B/ })).toBeVisible()
  await expect(contact.getByRole("button", { name: /Copy DEMO-01-C/ })).toBeVisible()
  await page.getByRole("button", { name: "Update Follow-up" }).click()
  await expect(dialog.getByLabel("Mobile Number")).toHaveValue("DEMO-01-B\nDEMO-01-C")
  await dialog.getByLabel("Mobile Number").fill("")
  await recordContact(dialog)
  await dialog.getByRole("button", { name: "Save follow-up" }).click()
  await page.goto("/follow-ups?customer=ob-1")
  await expect(page.getByRole("table")).toContainText("Not available")
})

test("keeps shared pages and follow-up actions within office viewports", async ({ page }) => {
  test.setTimeout(60_000)
  const routes = [
    ["/", "Dashboard"], ["/sales", "Sales Analysis"], ["/products", "Product Analysis"],
    ["/customers", "Customer Analysis"], ["/import", "Import Data"], ["/settings", "Settings"],
  ]
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport)
    for (const [url, heading] of routes) {
      await page.goto(url)
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
    }
    await page.goto("/follow-ups?customer=ob-1")
    const table = page.getByRole("table", { name: "All follow-ups" })
    await expect(table).toBeVisible()
    expect(await table.getByRole("row").last().evaluate(row => row.getBoundingClientRect().height)).toBeLessThanOrEqual(72)
    const update = table.getByRole("button", { name: "Update Follow-up" })
    expect(await update.evaluate(button => button.getBoundingClientRect().right)).toBeLessThanOrEqual(viewport.width)
    await update.click()
    const dialog = page.getByRole("dialog")
    const box = (await dialog.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
    await expect(dialog.getByRole("button", { name: "Save follow-up" })).toBeVisible()
    await page.keyboard.press("Escape")
  }
})
