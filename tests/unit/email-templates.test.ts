import { describe, expect, it } from "vitest"
import {
  EMAIL_TEMPLATES,
  isInternalEmail,
  isValidCustomerEmail,
  renderEmailTemplate,
  suggestEmailTemplate,
} from "../../src/domain/follow-ups/email-templates"

describe("email-templates", () => {
  it("contains all 10 expected templates", () => {
    expect(EMAIL_TEMPLATES.length).toBe(10)
    const keys = EMAIL_TEMPLATES.map(t => t.key)
    expect(keys).toEqual(expect.arrayContaining([
      "current-fy-overdue",
      "reactivation",
      "repeat-dev",
      "new-business",
      "grace-period",
      "active",
      "quotation-followup",
      "order-confirmation",
      "complaint-resolution",
      "festival-wishes",
    ]))
  })

  it("suggests templates for all 6 segments", () => {
    expect(suggestEmailTemplate({ segment: "current-fy-overdue", openComplaint: false, latestOutcome: null }).key).toBe("current-fy-overdue")
    expect(suggestEmailTemplate({ segment: "reactivation", openComplaint: false, latestOutcome: null }).key).toBe("reactivation")
    expect(suggestEmailTemplate({ segment: "repeat-dev", openComplaint: false, latestOutcome: null }).key).toBe("repeat-dev")
    expect(suggestEmailTemplate({ segment: "new-business", openComplaint: false, latestOutcome: null }).key).toBe("new-business")
    expect(suggestEmailTemplate({ segment: "grace-period", openComplaint: false, latestOutcome: null }).key).toBe("grace-period")
    expect(suggestEmailTemplate({ segment: "active", openComplaint: false, latestOutcome: null }).key).toBe("active")
  })

  it("prioritizes open complaint, quotation, and order outcomes over segment", () => {
    expect(suggestEmailTemplate({ segment: "active", openComplaint: true, latestOutcome: "Quotation Sent" }).key).toBe("complaint-resolution")
    expect(suggestEmailTemplate({ segment: "reactivation", openComplaint: false, latestOutcome: "Quotation Sent" }).key).toBe("quotation-followup")
    expect(suggestEmailTemplate({ segment: "reactivation", openComplaint: false, latestOutcome: "Quotation Requested" }).key).toBe("quotation-followup")
    expect(suggestEmailTemplate({ segment: "repeat-dev", openComplaint: false, latestOutcome: "Order Confirmed" }).key).toBe("order-confirmation")
    expect(suggestEmailTemplate({ segment: "repeat-dev", openComplaint: false, latestOutcome: "Order Expected" }).key).toBe("order-confirmation")
    expect(suggestEmailTemplate(undefined).key).toBe("new-business")
  })

  it("renders every template without leaving raw placeholder tags", () => {
    for (const tpl of EMAIL_TEMPLATES) {
      const rendered = renderEmailTemplate(tpl, {
        companyName: "Acme Corp",
        contactPerson: "Roshan",
        lastPurchaseDate: "15/11/2026",
        staffName: "Shanaz",
        topProducts: "A4 Paper, Box File",
        occasion: "Pongal",
        senderCompany: "Office Bazzar",
      })
      expect(rendered.subject.length).toBeGreaterThan(0)
      expect(rendered.body.length).toBeGreaterThan(0)
      expect(rendered.subject).not.toMatch(/\{\{.*\}\}/)
      expect(rendered.body).not.toMatch(/\{\{.*\}\}/)
      expect(rendered.body).toContain("Roshan")
      expect(rendered.body).toContain("Shanaz")
    }
  })

  it("falls back to company team greeting when contact person is missing or generic", () => {
    const tpl = EMAIL_TEMPLATES.find(t => t.key === "new-business")!
    const missing = renderEmailTemplate(tpl, { companyName: "Zenith Ltd", staffName: "Divya" })
    expect(missing.body).toContain("Dear Zenith Ltd Team,")
    const admin = renderEmailTemplate(tpl, { companyName: "Zenith Ltd", contactPerson: "Admin", staffName: "Divya" })
    expect(admin.body).toContain("Dear Zenith Ltd Team,")
  })

  it("blocks internal @officebazzar.com addresses and rejects malformed emails", () => {
    expect(isInternalEmail("sales@officebazzar.com")).toBe(true)
    expect(isInternalEmail("STAFF@OFFICEBAZZAR.COM")).toBe(true)
    expect(isInternalEmail("buyer@client.co.in")).toBe(false)

    expect(isValidCustomerEmail("buyer@client.co.in")).toBe(true)
    expect(isValidCustomerEmail("a.b+1@sub.company.com")).toBe(true)
    expect(isValidCustomerEmail("")).toBe(false)
    expect(isValidCustomerEmail("not-an-email")).toBe(false)
    expect(isValidCustomerEmail("bad..dot@company.com")).toBe(false)
    expect(isValidCustomerEmail(".leading@company.com")).toBe(false)
    expect(isValidCustomerEmail("trailing.@company.com")).toBe(false)
  })
})
