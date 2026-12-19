import type { Customer, DemoState } from "../domain/types"
import { parseMobileNumbers } from "../domain/follow-ups/follow-ups"
import { groupBy } from "../utils/group-by"
import { importCounts, type Validation, type ImportStatus } from "./import-validation"

export type MobileSource = { partyName: string; mobile: string }
export type MobileIssue = "missing" | "invalid" | "ambiguous" | "unmatched" | "existing" | "source-conflict"
export interface MobilePreviewRow extends Validation {
  index: number
  source: MobileSource
  customer?: Customer
  proposed: string[]
  issue?: MobileIssue
}

export const mobileFixture: MobileSource[] = [
  { partyName: "  COPPERFERN   PRODUCTS ", mobile: "DEMO-05-X, DEMO-05-Y" },
  { partyName: "Fablegrove Distributors", mobile: "DEMO-10-X" },
  { partyName: "Asterfen Trading", mobile: "DEMO-01-X" },
  { partyName: "Amberloom Industries", mobile: "DEMO-02-A" },
  { partyName: "Brindleleaf Supply", mobile: "" },
  { partyName: "Cedarvale Components", mobile: "DEMO-INVALID" },
  { partyName: "Asterfen Trading East Branch", mobile: "DEMO-91-X" },
  { partyName: "Juniperwick Manufacturing", mobile: "DEMO-15-X" },
  { partyName: "Juniperwick Manufacturing", mobile: "DEMO-15-Y" },
]

const partyKey = (name: string) => name.trim().replace(/\s+/gu, " ").toLowerCase()
const numberKey = (number: string) => number.startsWith("DEMO-") ? number : number.replace(/[\s().-]/g, "")
const numbersKey = (numbers: string[]) => [...new Set(numbers.map(numberKey))].sort().join("|")

export function previewMobileImport(state: DemoState, batch = mobileFixture) {
  const accounts = groupBy(state.customers, customer => partyKey(customer.name))
  const rows: MobilePreviewRow[] = batch.map((source, index) => {
    const matches = accounts.get(partyKey(source.partyName)) ?? []
    const customer = matches.length === 1 ? matches[0] : undefined
    const result = (status: ImportStatus, message: string, issue?: MobileIssue, proposed: string[] = []) =>
      ({ index, source, customer, proposed, status, message, issue })
    if (matches.length > 1) return result("Requires review", "More than one account has this normalized name.", "ambiguous")
    if (!customer) return result("Unmatched", "No customer matches the full party name.", "unmatched")
    if (!source.mobile.trim()) return result("Rejected", "No mobile number supplied. Existing numbers stay unchanged.", "missing")
    const value = parseMobileNumbers(source.mobile)
    if (!value.success || !value.data.length) return result("Rejected", "Mobile numbers are invalid or cannot be separated reliably.", "invalid")
    const proposed = [...new Map(value.data.map(number => [numberKey(number), number])).values()]
    return result("Ready", "Fills a blank mobile record.", undefined, proposed)
  })
  for (const entries of groupBy(rows.filter(row => row.status === "Ready"), row => row.customer!.id).values()) {
    const first = entries[0]
    if (new Set(entries.map(row => numbersKey(row.proposed))).size > 1) {
      for (const row of entries) Object.assign(row, { status: "Requires review", message: "Multiple source rows propose different numbers.", issue: "source-conflict" })
      continue
    }
    for (const row of entries.slice(1)) Object.assign(row, { status: "Duplicate", message: "Repeats another source row for this customer." })
    const existing = first.customer?.mobileNumbers ?? []
    if (!existing.length) continue
    if (numbersKey(existing) === numbersKey(first.proposed)) {
      Object.assign(first, { status: "Duplicate", message: "The customer already has these numbers." })
    } else {
      Object.assign(first, { status: "Requires review", message: "The customer already has numbers. Review before replacing the whole list.", issue: "existing" })
    }
  }
  return { reportType: "mobiles" as const, rows, ...importCounts(rows), matched: new Set(rows.flatMap(row => row.customer ? [row.customer.id] : [])).size }
}

export function mobileImportUpdates(preview: ReturnType<typeof previewMobileImport>, replacements: number[]) {
  if (replacements.some(index => preview.rows.find(row => row.index === index)?.issue !== "existing")) {
    throw new Error("An approved replacement is no longer valid. Review a new preview.")
  }
  return preview.rows.filter(row => row.status === "Ready" || (row.issue === "existing" && replacements.includes(row.index)))
}
