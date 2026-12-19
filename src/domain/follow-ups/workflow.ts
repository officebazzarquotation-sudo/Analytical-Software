import type { FollowUpInput } from "../types"

export const operationalTabs = [
  ["to-contact", "To Contact"], ["in-progress", "In Progress"], ["quotation-order", "Quotation & Order"],
  ["scheduled", "Scheduled"], ["completed", "Completed"],
] as const

export const followUpTabs = [...operationalTabs, ["all", "All"]] as const
export type OperationalTab = typeof operationalTabs[number][0]
export type CustomerResponse = FollowUpInput["response"]

export const responseWorkflow = {
  "No response": { status: "Contacted", action: "Retry call" },
  "Awaiting response": { status: "Contacted", action: "Check for a reply" },
  "Sufficient stock": { status: "Scheduled", action: "Contact later" },
  "Requirement expected": { status: "Scheduled", action: "Confirm requirement later" },
  "Quotation required": { status: "Contacted", action: "Prepare quotation" },
  "Quotation sent": { status: "Contacted", action: "Follow up quotation" },
  "Order expected": { status: "Contacted", action: "Confirm expected order" },
  "No requirement": { status: "Completed", action: "Close current follow-up" },
  "Wrong number": { status: "Contacted", action: "Find and update mobile number" },
  "Other": { status: "Contacted", action: "Review remarks" },
} as const satisfies Record<CustomerResponse, { status: FollowUpInput["status"]; action: string }>

export function isSalesResponse(response: CustomerResponse | null) {
  return response === "Quotation required" || response === "Quotation sent" || response === "Order expected"
}

export function operationalTab(attempt: Pick<FollowUpInput, "response" | "status"> | null, futureCallback: boolean): OperationalTab {
  if (attempt?.status === "Completed") return "completed"
  if (futureCallback) return "scheduled"
  if (!attempt) return "to-contact"
  return isSalesResponse(attempt.response) ? "quotation-order" : "in-progress"
}

export function tabLabel(tab: OperationalTab) {
  return operationalTabs.find(([key]) => key === tab)![1]
}
