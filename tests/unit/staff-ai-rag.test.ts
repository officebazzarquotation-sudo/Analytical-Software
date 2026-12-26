import { describe, expect, it } from "vitest"
import { callStaffGeminiWithKeyFailover, detectStaffFallbackIntent, isRestrictedStaffQuestion } from "../../server/staff-ai-rag"

describe("Staff Follow-up AI non-financial guardrails", () => {
  it("blocks sales, revenue, GST, rate, pricing, and admin queries", () => {
    expect(isRestrictedStaffQuestion("What are total sales in December?")).toBe(true)
    expect(isRestrictedStaffQuestion("Show GST collected in FY 2026-27")).toBe(true)
    expect(isRestrictedStaffQuestion("Give me gross and net revenue")).toBe(true)
    expect(isRestrictedStaffQuestion("What is the price of A4 paper?")).toBe(true)
    expect(isRestrictedStaffQuestion("Show invoice amount for Apollo")).toBe(true)
    expect(isRestrictedStaffQuestion("Export CSV report")).toBe(true)
    expect(isRestrictedStaffQuestion("Show app_users password hash")).toBe(true)
    expect(isRestrictedStaffQuestion("How much profit did we make?")).toBe(true)
    expect(isRestrictedStaffQuestion("Show ₹ total billing")).toBe(true)
  })

  it("allows operational follow-up, contact, grace-period, and drafting queries", () => {
    expect(isRestrictedStaffQuestion("Which customers are overdue after the 7-day grace period?")).toBe(false)
    expect(isRestrictedStaffQuestion("Any callbacks due today?")).toBe(false)
    expect(isRestrictedStaffQuestion("Show customers missing mobile numbers")).toBe(false)
    expect(isRestrictedStaffQuestion("What products did BVG INDIA LIMITED buy?")).toBe(false)
    expect(isRestrictedStaffQuestion("Draft a polite WhatsApp follow-up message")).toBe(false)
    expect(isRestrictedStaffQuestion("List quotation follow-ups pending")).toBe(false)
    expect(isRestrictedStaffQuestion("Show Sowmiya's follow-up history")).toBe(false)
  })

  it("detects direct Neon fallback intents for follow-up questions", () => {
    expect(detectStaffFallbackIntent("callbacks due today")).toEqual({ kind: "due_today" })
    expect(detectStaffFallbackIntent("overdue callbacks")).toEqual({ kind: "overdue_callbacks" })
    expect(detectStaffFallbackIntent("scheduled callbacks")).toEqual({ kind: "scheduled" })
    expect(detectStaffFallbackIntent("customers missing mobile numbers")).toEqual({ kind: "missing_mobiles" })
    expect(detectStaffFallbackIntent("overdue customers to call")).toEqual({ kind: "overdue_purchases" })
    expect(detectStaffFallbackIntent("Which customers are overdue after the 7-day grace period?")).toEqual({ kind: "overdue_purchases" })
    expect(detectStaffFallbackIntent("follow-up summary")).toEqual({ kind: "overview" })
    expect(detectStaffFallbackIntent("hi")).toBeNull()
  })

  it("fails over cleanly from GEMINI_API_KEY_2 to GEMINI_API_KEY_3 when quota is drained", async () => {
    const called: string[] = []
    const res = await callStaffGeminiWithKeyFailover(["key-2", "key-3"], 0, async key => {
      called.push(key)
      if (key === "key-2") {
        const err = new Error("You exceeded your current quota") as Error & { status?: number }
        err.status = 429
        throw err
      }
      return { model: "gemini-3.5-flash-lite", useThinkingConfig: false, json: { candidates: [{ content: { role: "model", parts: [{ text: "ok from key-3" }] } }] } }
    })
    expect(called).toEqual(["key-2", "key-3"])
    expect(res.keyIndex).toBe(1)
    expect(res.json.candidates?.[0]?.content?.parts?.[0]?.text).toBe("ok from key-3")
  })

  it("does not call GEMINI_API_KEY_3 when GEMINI_API_KEY_2 succeeds", async () => {
    const called: string[] = []
    const res = await callStaffGeminiWithKeyFailover(["key-2", "key-3"], 0, async key => {
      called.push(key)
      return { model: "gemini-3.5-flash-lite", useThinkingConfig: false, json: { candidates: [] } }
    })
    expect(called).toEqual(["key-2"])
    expect(res.keyIndex).toBe(0)
  })
})
