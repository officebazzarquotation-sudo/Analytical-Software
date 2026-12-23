import type { CommunicationMethod, FollowUpInput } from "../types"

export const operationalTabs = [
  ["to-contact", "To Contact"], ["in-progress", "In Progress"], ["quotation-order", "Quotation & Order"],
  ["complaint", "Complaint"], ["scheduled", "Scheduled"], ["completed", "Completed"],
] as const

export const followUpTabs = [...operationalTabs, ["all", "All"]] as const
export type OperationalTab = typeof operationalTabs[number][0]
export type CustomerResponse = FollowUpInput["response"]
export type NextAction = "continue" | "schedule" | "close"
export const actionOptions = { continue: "Continue follow-up", schedule: "Schedule callback", close: "Close current task" } as const
export const responseGroups = [
  ["Communication", ["No response", "Awaiting response", "Wrong number"]],
  ["Customer requirement", ["Sufficient stock", "Requirement expected", "No requirement"]],
  ["Quotation and order", ["Quotation required", "Quotation sent", "Order expected"]],
  ["Support", ["Complaint"]],
  ["Other", ["Other"]],
] as const satisfies ReadonlyArray<readonly [string, readonly CustomerResponse[]]>

export const responseWorkflow = {
  "No response": { status: "Contacted", action: "Retry contact" },
  "Awaiting response": { status: "Contacted", action: "Follow up for reply" },
  "Sufficient stock": { status: "Scheduled", action: "Schedule a future callback" },
  "Requirement expected": { status: "Scheduled", action: "Schedule a requirement check" },
  "Quotation required": { status: "Contacted", action: "Prepare quotation" },
  "Quotation sent": { status: "Contacted", action: "Follow up quotation" },
  "Order expected": { status: "Contacted", action: "Confirm order" },
  "No requirement": { status: "Completed", action: "Close current task or schedule a callback" },
  "Wrong number": { status: "Contacted", action: "Obtain correct mobile number" },
  "Complaint": { status: "Contacted", action: "Resolve customer complaint" },
  "Other": { status: "Contacted", action: "Continue follow-up" },
} as const satisfies Record<CustomerResponse, { status: FollowUpInput["status"]; action: string }>

export function isSalesResponse(response: CustomerResponse | null) {
  return response === "Quotation required" || response === "Quotation sent" || response === "Order expected"
}

export function isComplaintResponse(response: CustomerResponse | null) {
  return response === "Complaint"
}

export function operationalTab(attempt: Pick<FollowUpInput, "response" | "status"> | null, futureCallback: boolean): OperationalTab {
  if (attempt?.status === "Completed") return "completed"
  if (futureCallback) return "scheduled"
  if (!attempt) return "to-contact"
  if (isComplaintResponse(attempt.response)) return "complaint"
  return isSalesResponse(attempt.response) ? "quotation-order" : "in-progress"
}

export function tabLabel(tab: OperationalTab) {
  return operationalTabs.find(([key]) => key === tab)![1]
}

export function recommendedAction(response: CustomerResponse, method: CommunicationMethod | "") {
  const action = responseWorkflow[response].action
  if (!method || (response !== "No response" && response !== "Awaiting response")) return action
  return action + (method === "Phone Call" ? " by phone" : method === "Email" ? " by email" : " on WhatsApp")
}

export function actionForResponse(response: CustomerResponse | ""): NextAction | "" {
  if (!response || response === "No requirement") return ""
  return responseWorkflow[response].status === "Scheduled" ? "schedule" : "continue"
}

export function actionOutcome(response: CustomerResponse, action: NextAction, callback: string, today: string) {
  const status = { continue: "Contacted", schedule: "Scheduled", close: "Completed" }[action] as FollowUpInput["status"]
  const nextDate = action === "schedule" ? callback : ""
  return { status, nextDate, stage: operationalTab({ response, status }, action === "schedule" && (!callback || callback > today)) }
}
