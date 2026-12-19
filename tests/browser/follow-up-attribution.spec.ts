import { expect, test } from "@playwright/test"
import { join } from "node:path"
import { recordContact } from "./record-contact"

test("validates and retains each interaction's person and method", async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.clock.setFixedTime(new Date("2026-12-07T06:00:00Z"))
  await page.goto("/follow-ups?customer=ob-4")
  const table = page.getByRole("table")
  const editor = page.getByRole("dialog", { name: "Update follow-up" })
  const person = editor.getByRole("combobox", { name: "Follow-up By" })
  const open = () => table.getByRole("button", { name: "Update Follow-up" }).click()
  const save = () => editor.getByRole("button", { name: "Save follow-up" }).click()
  const screens = process.env.OB_ATTRIBUTION_SCREENSHOTS

  await expect(table.getByRole("cell", { name: "Not recorded Not recorded", exact: true })).toBeVisible()
  await open()
  await expect(person).toHaveValue("")
  await expect(editor.getByRole("radio", { checked: true })).toHaveCount(0)
  if (screens) await editor.screenshot({ path: join(screens, "update-follow-up.png") })
  await save()
  await expect(editor.getByText("Select a person or enter a name.")).toBeVisible()
  await expect(editor.getByText("Select a communication method.")).toBeVisible()
  await recordContact(editor)
  await editor.getByLabel("Customer Response").selectOption("Quotation required")
  await save()
  await expect(table).toContainText("Sowmiya")
  await expect(table).toContainText("Phone Call")

  await open()
  await person.selectOption("Divya")
  await editor.getByRole("radio", { name: "Email" }).check()
  await editor.getByLabel("Customer Response").selectOption("Quotation sent")
  await save()
  await expect(table).toContainText("Divya")

  await open()
  await person.selectOption("custom")
  await editor.getByRole("radio", { name: "WhatsApp" }).check()
  await editor.getByLabel("Customer Response").selectOption("Awaiting response")
  await editor.getByLabel("Enter Person Name").fill("   ")
  await save()
  await expect(editor.getByText("Select a person or enter a name.")).toBeVisible()
  await editor.getByLabel("Enter Person Name").fill("  Demo Colleague  ")
  if (screens) {
    await editor.getByLabel("Enter Person Name").fill("Demo Colleague")
    await editor.getByLabel("Enter Person Name").blur()
    await editor.screenshot({ path: join(screens, "manual-person.png") })
    await editor.getByLabel("Enter Person Name").fill("  Demo Colleague  ")
  }
  await save()
  await expect(table).toContainText("Demo Colleague")
  await page.reload()
  await page.getByRole("tab", { name: /^In Progress/ }).click()
  await page.getByRole("combobox", { name: "Follow-up By" }).selectOption({ label: "Demo Colleague" })
  await page.getByRole("combobox", { name: "Communication Method" }).selectOption("WhatsApp")
  await page.getByRole("combobox", { name: "Customer Response" }).selectOption("Awaiting response")
  await page.getByRole("combobox", { name: "Follow-up Status" }).selectOption("Contacted")
  await expect(page.getByText("1 matching customer", { exact: true })).toBeVisible()
  await expect(table).toContainText("WhatsApp")
  if (screens) await page.screenshot({ path: join(screens, "follow-up-report.png"), fullPage: true })
  await page.getByRole("combobox", { name: "Follow-up By" }).selectOption({ label: "Divya" })
  await expect(page.getByText("0 matching customers", { exact: true })).toBeVisible()
  await page.getByRole("combobox", { name: "Follow-up By" }).selectOption({ label: "Demo Colleague" })
  await table.getByRole("button", { name: /reasons for Cedarvale|View details for Cedarvale/ }).click()
  const details = page.getByRole("dialog", { name: "Follow-up details" })
  await expect(details).toContainText("Follow-up By: Demo Colleague")
  await details.getByRole("link", { name: "View conversation history" }).click()
  const history = page.locator(".customer-history")
  for (const [response, name, method] of [
    ["Quotation required", "Sowmiya", "Phone Call"],
    ["Quotation sent", "Divya", "Email"],
    ["Awaiting response", "Demo Colleague", "WhatsApp"],
  ]) {
    const interaction = history.locator(":scope > li").filter({ hasText: response })
    await expect(interaction).toContainText("Follow-up By: " + name)
    await expect(interaction).toContainText("Communication Method: " + method)
  }
  await expect(history).toContainText("Communication Method: Not recorded")
  if (screens) await page.screenshot({ path: join(screens, "conversation-history.png"), fullPage: true })
})
