import type { Locator } from "@playwright/test"

export async function recordContact(dialog: Locator) {
  await dialog.getByRole("combobox", { name: "Follow-up By", exact: true }).selectOption("Sowmiya")
  await dialog.getByRole("radio", { name: "Phone Call" }).check()
}
