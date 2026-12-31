import type { CustomerSegment, V2CustomerRecord } from "./v2"

export type EmailTemplateKey =
  | "current-fy-overdue"
  | "reactivation"
  | "repeat-dev"
  | "new-business"
  | "grace-period"
  | "active"
  | "quotation-followup"
  | "order-confirmation"
  | "complaint-resolution"
  | "festival-wishes"

export interface EmailTemplateDef {
  key: EmailTemplateKey
  label: string
  categoryLabel: string
  segment?: CustomerSegment
  description: string
  subject: string
  body: string
}

export interface EmailTemplateContext {
  companyName: string
  contactPerson?: string
  lastPurchaseDate?: string
  staffName: string
  topProducts?: string
  occasion?: string
  senderCompany?: string
}

export const INTERNAL_EMAIL_DOMAIN = "officebazzar.com"

export function isValidCustomerEmail(raw: string): boolean {
  const email = raw.trim().toLowerCase()
  if (!email) return false
  if (email.startsWith(".") || email.includes("..") || email.includes(".@") || email.includes("@.")) return false
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,10}$/i.test(email)
}

export function isInternalEmail(raw: string): boolean {
  const email = raw.trim().toLowerCase()
  return email.endsWith("@" + INTERNAL_EMAIL_DOMAIN) || email.includes("@" + INTERNAL_EMAIL_DOMAIN)
}

export const EMAIL_TEMPLATES: ReadonlyArray<EmailTemplateDef> = [
  {
    key: "current-fy-overdue",
    label: "Reorder Reminder",
    categoryLabel: "Current FY Overdue",
    segment: "current-fy-overdue",
    description: "Friendly reminder for regular buyers past their 7-day buffer.",
    subject: "Checking in on your next supply requirement — {{company}}",
    body: [
      "Dear {{greeting}},",
      "",
      "Hope you are doing well.",
      "",
      "We noticed your last order with {{sender_company}} was on {{last_purchase_date}}. Since your team usually reorders around this time, we wanted to check if you are running low on any office supplies{{products_clause}}.",
      "",
      "Please share your requirement list by reply, and we will arrange quick dispatch at your best corporate rates.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "reactivation",
    label: "We Miss You / Reactivation",
    categoryLabel: "Customer Reactivation",
    segment: "reactivation",
    description: "Warm reconnect for previous-year regular buyers.",
    subject: "We would love to support {{company}} again",
    body: [
      "Dear {{greeting}},",
      "",
      "It has been a while since we last supplied to {{company}}{{last_order_clause}}, and we truly value the association we had with your team.",
      "",
      "We would love to know if there are any upcoming requirements in stationery, housekeeping, pantry, computer consumables, or safety products — or if you would like us to share our latest updated rate list.",
      "",
      "Just reply to this email or give us a call anytime. We are happy to help!",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "repeat-dev",
    label: "Repeat Purchase Check-in",
    categoryLabel: "Repeat Purchase Development",
    segment: "repeat-dev",
    description: "Gentle check-in for customers who bought once or twice.",
    subject: "Hope your last order from {{sender_company}} worked well",
    body: [
      "Dear {{greeting}},",
      "",
      "Thank you once again for ordering with {{sender_company}}{{last_order_clause}}.",
      "",
      "We hope everything reached your team in good condition and met your expectations. Please let us know if you need a refill or any other office essentials — we supply stationery, housekeeping items, pantry essentials, cartridges, boards, and safety products under one roof.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "new-business",
    label: "Company Introduction & Catalogue",
    categoryLabel: "New Business Development",
    segment: "new-business",
    description: "Introductory email for saved contacts without recorded invoices.",
    subject: "Office supplies & corporate support for {{company}} — {{sender_company}}",
    body: [
      "Dear {{greeting}},",
      "",
      "Greetings from {{sender_company}}!",
      "",
      "We supply complete workplace essentials to corporate offices, hospitals, institutions, and factories across Tamil Nadu — including:",
      "• Office Stationery & Copier Paper",
      "• Housekeeping & Hygiene Consumables",
      "• Pantry Refreshments",
      "• Printers, Toners & Computer Consumables",
      "• Whiteboards, Notice Boards & Safety Products",
      "",
      "If you are the right person to receive our product catalogue and corporate quotation, please reply with your current requirement list and we will gladly assist you.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "grace-period",
    label: "Gentle Upcoming-Stock Note",
    categoryLabel: "Grace Period",
    segment: "grace-period",
    description: "Soft check-in during the 7-day buffer (no overdue wording).",
    subject: "Quick check-in on your upcoming office supplies, {{company}}",
    body: [
      "Dear {{greeting}},",
      "",
      "Hope your week is going smoothly.",
      "",
      "Just a quick, no-pressure check-in from {{sender_company}} in case your team needs to plan an upcoming restock soon{{products_clause}}. Whenever you are ready, simply reply with your list and we will keep everything ready for timely delivery.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "active",
    label: "Thank-You & Appreciation",
    categoryLabel: "Active Customers",
    segment: "active",
    description: "Relationship note for active customers ordering on time.",
    subject: "Thank you for partnering with {{sender_company}}, {{company}}",
    body: [
      "Dear {{greeting}},",
      "",
      "Thank you for continuing to trust {{sender_company}} for your workplace supply needs{{last_order_clause}}.",
      "",
      "If there is any new item, bulk requirement, or delivery feedback we can support you with, please feel free to reply anytime — our team is always glad to help.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "quotation-followup",
    label: "Quotation Follow-up",
    categoryLabel: "Quotation & Order",
    description: "Follow up politely after sending or receiving a quotation request.",
    subject: "Follow-up on our quotation — {{company}}",
    body: [
      "Dear {{greeting}},",
      "",
      "Hope you had a chance to review our quotation shared recently for {{company}}.",
      "",
      "Please let us know if you need any clarification on specifications, quantities, pricing, or delivery timelines. We will be glad to proceed as soon as we receive your confirmation.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "order-confirmation",
    label: "Order Confirmation & Thanks",
    categoryLabel: "Quotation & Order",
    description: "Confirm receipt of an order and reassure timely dispatch.",
    subject: "Thank you — your order update from {{sender_company}}",
    body: [
      "Dear {{greeting}},",
      "",
      "Thank you for confirming your order with {{sender_company}}.",
      "",
      "Our team is processing your items and will keep you posted on dispatch and delivery details. Feel free to reply if you have any urgent delivery instructions.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "complaint-resolution",
    label: "Complaint Response / Update",
    categoryLabel: "Complaint",
    description: "Prompt, empathetic acknowledgement and resolution follow-up.",
    subject: "Regarding your recent feedback — {{company}}",
    body: [
      "Dear {{greeting}},",
      "",
      "Thank you for bringing your concern to our attention. We sincerely apologize for any inconvenience caused to {{company}}.",
      "",
      "We are actively reviewing this and working to resolve it as quickly as possible. Please reply if you would like to share any additional details or photos so we can assist you immediately.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
  {
    key: "festival-wishes",
    label: "Festival / New Year Wishes",
    categoryLabel: "Wishes & Greeting",
    description: "Warm greeting message for festivals, New Year, or milestones.",
    subject: "Warm {{occasion}} wishes from {{sender_company}}!",
    body: [
      "Dear {{greeting}},",
      "",
      "Wishing you and the entire team at {{company}} a very happy and prosperous {{occasion}}!",
      "",
      "Thank you for your continued support and partnership with {{sender_company}}. We look forward to serving you in the days ahead.",
      "",
      "Warm regards,",
      "{{staff_name}}",
      "{{sender_company}}",
    ].join("\n"),
  },
]

export function suggestEmailTemplate(record?: Pick<
  V2CustomerRecord,
  "segment" | "openComplaint" | "latestOutcome"
>): EmailTemplateDef {
  if (record?.openComplaint) {
    return EMAIL_TEMPLATES.find(t => t.key === "complaint-resolution")!
  }
  if (
    record?.latestOutcome === "Quotation Sent" ||
    record?.latestOutcome === "Quotation Requested"
  ) {
    return EMAIL_TEMPLATES.find(t => t.key === "quotation-followup")!
  }
  if (
    record?.latestOutcome === "Order Confirmed" ||
    record?.latestOutcome === "Order Expected"
  ) {
    return EMAIL_TEMPLATES.find(t => t.key === "order-confirmation")!
  }
  if (record?.segment) {
    const match = EMAIL_TEMPLATES.find(t => t.segment === record.segment)
    if (match) return match
  }
  return EMAIL_TEMPLATES.find(t => t.key === "new-business")!
}

export function renderEmailTemplate(
  template: EmailTemplateDef,
  ctx: EmailTemplateContext,
): { subject: string; body: string } {
  const company = ctx.companyName.trim() || "your team"
  const sender = ctx.senderCompany?.trim() || "Office Bazzar"
  const staff = ctx.staffName.trim() || "Team Office Bazzar"
  const contact = ctx.contactPerson?.trim()
  const greeting = contact && !/^(\.|admin|authorized officer|corporate reception)/i.test(contact)
    ? contact.replace(/[\r\n]+/g, " ")
    : `${company} Team`
  const lastDate = ctx.lastPurchaseDate?.trim() || ""
  const products = ctx.topProducts?.trim() || ""
  const occasion = ctx.occasion?.trim() || "New Year"

  const tokens: Record<string, string> = {
    company,
    greeting,
    sender_company: sender,
    staff_name: staff,
    occasion,
    last_purchase_date: lastDate || "your recent purchase",
    last_order_clause: lastDate ? ` (last order: ${lastDate})` : "",
    products_clause: products ? ` (such as ${products})` : "",
  }
  const replace = (text: string) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => tokens[key] ?? "")

  return {
    subject: replace(template.subject).trim(),
    body: replace(template.body).trim(),
  }
}
