import type { Locator } from "@playwright/test"

export async function recordContact(dialog: Locator) {
  await dialog.getByRole("combobox", { name: "Follow-up By", exact: true }).selectOption("Sowmiya")
  await dialog.getByRole("radio", { name: "Phone Call" }).check()
  const response = dialog.getByRole("combobox", { name: "Customer Response", exact: true })
  if (!await response.inputValue()) await response.selectOption("No response")
}

export async function chooseAction(dialog: Locator, action: "schedule" | "close") {
  const response = dialog.getByRole("combobox", { name: "Customer Response", exact: true })
  if (!await response.inputValue()) await response.selectOption("No response")
  const choice = dialog.getByRole("combobox", { name: "Next action", exact: true })
  if (!await choice.isVisible()) await dialog.getByRole("button", { name: "Change Action" }).click()
  await choice.selectOption(action)
}
