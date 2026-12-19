import { recordContact } from "./record-contact"
import { expect, test, type Page } from "@playwright/test"
import { operationalTabs as tabs } from "../../src/domain/follow-ups/workflow"
import { join } from "node:path"

async function expectDashboardCountsMatch(page: Page) {
  await page.goto("/")
  const counts = await Promise.all(tabs.map(([tab]) => page.locator('[data-queue="' + tab + '"]').innerText()))
  await page.getByRole("link", { name: "View Follow-up Report" }).click()
  for (const [index, [, tab]] of tabs.entries()) {
    await expect(page.getByRole("tab", { name: new RegExp("^" + tab) }).locator(".tab-count")).toHaveText(counts[index])
  }
}

test("keeps one compact row per account and exposes each analytical reason", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-07T06:00:00Z"))
  await page.goto("/follow-ups?tab=all")
  await page.getByRole("searchbox").fill("Asterfen")
  const row = page.getByRole("table").locator("tbody tr")
  await expect(row).toHaveCount(1)
  await expect(row.locator(".follow-up-reason strong")).toHaveCount(1)
  await expect(row).not.toContainText("A4 Paper is beyond its usual purchase window.")
  const details = row.getByRole("button", { name: /more reasons for Asterfen Trading/ })
  const count = Number((await details.innerText()).match(/\d+/)?.[0])
  expect(count).toBeGreaterThan(0)
  await details.focus()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Follow-up details" })
  await expect(dialog.locator(".reason-entry")).toHaveCount(count + 1)
  await expect(dialog).toContainText("A4 Paper is beyond its usual purchase window")
  await expect(dialog.getByRole("heading", { name: "Category Requirements" })).toBeVisible()
  await expect(dialog.getByRole("link", { name: "View conversation history" })).toHaveAttribute("href", "/customers/ob-1?tab=follow-ups")
  await page.keyboard.press("Escape")
  await expect(details).toBeFocused()
})

test("tracks quotation, order and wrong-number responses on one current task", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-07T06:00:00Z"))
  await page.goto("/follow-ups?tab=all")
  const screenshots = process.env.OB_FOLLOW_UP_SCREENSHOTS
  const report = page.getByRole("table")
  await expect(report).toBeVisible()
  if (screenshots) await page.screenshot({ path: join(screenshots, "follow-up-report.png"), fullPage: true })
  await page.getByRole("searchbox").fill("Asterfen")
  const dialog = page.getByRole("dialog", { name: "Update follow-up" })
  for (const response of ["Quotation required", "Quotation sent", "Order expected", "Wrong number", "No requirement"]) {
    await report.getByRole("button", { name: "Update Follow-up" }).click()
    await dialog.getByLabel("Customer Response").selectOption(response)
    if (response === "Quotation required") {
      await expect(dialog).toContainText("Prepare quotation")
      await expect(dialog).toContainText("After saving: Quotation & Order.")
      if (screenshots) await dialog.screenshot({ path: join(screenshots, "update-follow-up.png") })
    }
    if (response === "Wrong number") {
      await expect(dialog).toContainText("Find and update mobile number")
      await dialog.getByRole("textbox", { name: "Mobile Number", exact: true }).fill("DEMO-91-A")
    }
    await recordContact(dialog)
    await dialog.getByRole("button", { name: "Save follow-up" }).click()
    await expect(report).toContainText(response)
    await expect(report.locator("tbody tr")).toHaveCount(1)
    if (response === "Quotation sent") {
      await page.getByRole("tab", { name: /^Quotation & Order/ }).click()
      await expect(report).toContainText("Follow up quotation")
      if (screenshots) await page.screenshot({ path: join(screenshots, "quotation-and-order.png"), fullPage: true })
      await page.getByRole("tab", { name: /^All/ }).click()
    }
  }
  await page.getByRole("tab", { name: /^To Contact/ }).click()
  await expect(page.getByText("0 matching customers", { exact: true })).toBeVisible()
  await page.getByRole("tab", { name: /^Completed/ }).click()
  await expect(report).toContainText("DEMO-91-A")
  await report.getByRole("link", { name: "Asterfen Trading", exact: true }).click()
  await page.getByRole("tab", { name: "Follow-up History" }).click()
  await expect(page.locator(".customer-history")).toContainText("Quotation sent")
  await expect(page.locator(".customer-history")).toContainText("Order expected")
})

test("validates, saves once, and moves a callback at Kolkata midnight while keeping Dashboard counts in sync", async ({ page }) => {
  test.setTimeout(60_000)
  await page.clock.setFixedTime(new Date("2027-03-31T18:29:59Z"))
  await expectDashboardCountsMatch(page)
  await page.getByRole("tab", { name: /^All/ }).click()
  await page.getByRole("searchbox").fill("Cedarvale")
  await page.getByRole("table").getByRole("button", { name: "Update Follow-up" }).click()
  const dialog = page.getByRole("dialog", { name: "Update follow-up" })
  await expect(dialog.getByLabel("Contact Date")).toHaveValue("2027-03-31")
  await dialog.getByLabel("Customer Response").selectOption("Quotation required")
  await dialog.getByLabel("Remarks").fill("Confirm the approved quotation in April.")
  await dialog.getByRole("combobox", { name: "Status", exact: true }).selectOption("Scheduled")
  const save = dialog.getByRole("button", { name: "Save follow-up" })
  await recordContact(dialog)
  await save.click()
  await expect(dialog.getByText("Enter a callback date for a scheduled follow-up.")).toBeVisible()
  await expect(dialog.getByLabel("Remarks")).toHaveValue("Confirm the approved quotation in April.")
  await dialog.getByLabel("Next Follow-up Date").fill("2027-04-01")
  await dialog.locator("form").evaluate(form => {
    const editor = form as HTMLFormElement
    editor.requestSubmit()
    editor.requestSubmit()
  })
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText("1 matching customer", { exact: true })).toBeVisible()
  await page.getByRole("tab", { name: /^Scheduled/ }).click()
  const scheduled = page.getByRole("table", { name: "Scheduled follow-ups" })
  await expect(scheduled).toContainText("Quotation required")
  await scheduled.getByRole("button", { name: /reasons for Cedarvale|View details for Cedarvale/ }).click()
  const evidence = page.getByRole("dialog", { name: "Follow-up details" })
  await expect(evidence).toContainText("Next callback 01/04/2027")
  await expect(evidence.getByText("Item evidence is incomplete or out of date.", { exact: false })).toHaveCount(1)
  await expect(evidence.getByText("Expected window", { exact: true })).toHaveCount(0)
  await evidence.getByRole("link", { name: "View conversation history" }).click()
  const history = page.locator(".customer-history")
  await expect(history.getByText("Confirm the approved quotation in April.")).toHaveCount(1)
  await expect(history).toContainText("Called the purchasing desk. Will try again.")
  await expectDashboardCountsMatch(page)
  await expect(page.getByText("Data freshness warning.", { exact: true })).toBeVisible()

  await page.clock.setFixedTime(new Date("2027-03-31T18:30:00Z"))
  await expectDashboardCountsMatch(page)
  await page.getByRole("tab", { name: /^Quotation & Order/ }).click()
  await page.getByRole("searchbox").fill("Cedarvale")
  const pending = page.getByRole("table", { name: "Quotation & Order follow-ups" })
  await expect(pending.locator("tbody tr")).toHaveCount(1)
  await expect(pending).toContainText("Callback due")
  await pending.getByRole("button", { name: /reasons for Cedarvale|View details for Cedarvale/ }).click()
  await expect(evidence).toContainText("Callback due 01/04/2027")
  await evidence.getByRole("link", { name: "View conversation history" }).click()
  await expect(history.getByText("Confirm the approved quotation in April.")).toHaveCount(1)
  await expect(history).toContainText("Called the purchasing desk. Will try again.")
})
