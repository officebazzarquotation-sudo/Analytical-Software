import { z } from "zod"
import { importFixture } from "../data/demo/seed"
import { demoImportLines } from "../data/demo/products"
import { invoiceSourceValues, summarizeInvoices } from "../domain/financial/invoices"
import type { DemoState, Invoice } from "../domain/types"
import type { InvoiceItem, ReportType } from "../domain/products/types"
import { groupBy } from "../utils/group-by"
import { importCounts, type Validation } from "./import-validation"
import { previewMobileImport } from "./mobile-import"

const paise = z.number({ error: "Enter a monetary amount in paise." }).int().nonnegative("Enter a non-negative monetary amount.")
const invoiceSchema = (today: string) => z.object({
  customerId: z.string().min(1, "Customer is required."),
  source: z.object({
    billNo: z.string().trim().min(1, "Bill number is required."),
    partyName: z.string().trim().min(1, "Customer name is required."),
    billDate: z.iso.date({ error: "Enter a valid bill date." }).refine(date => date <= today, "Bill date cannot be in the future."),
    gstAssessableAmount: paise,
    stateTaxAmount: paise.nullable(),
    centralTaxAmount: paise.nullable(),
    integratedTaxAmount: paise.nullable(),
    cessAmount: paise,
    billAmount: paise,
  }),
})

function demoInvoices(state: DemoState, today: string) {
  const previous = state.imports.find(run => run.reportType === "invoice")
  const storedDate = previous && (previous.latestTransaction ??
    state.invoices.find(invoice => invoice.source.billNo === "DEMO-IMP-001")?.source.billDate)
  return importFixture(storedDate ?? today)
}

function invoiceKey(invoice: Invoice) {
  return JSON.stringify([invoice.customerId, ...invoiceSourceValues(invoice.source)])
}

export function previewImport(state: DemoState, today: string, batch?: Invoice[]) {
  const fixture = demoInvoices(state, today)
  const source = batch ?? [...fixture, {
    ...fixture[3], source: { ...fixture[3].source, billAmount: fixture[3].source.billAmount + 100 },
  }]
  const stored = groupBy(state.invoices, invoice => invoice.source.billNo)
  const repeated = groupBy(source, invoice => invoice.source.billNo)
  const customers = new Set(state.customers.map(customer => customer.id))
  const schema = invoiceSchema(today)
  const seen = new Set<string>()
  const rows = source.map((invoice, index) => {
    const result = (status: Validation["status"], message: string) => ({ invoice, index, status, message })
    const validated = schema.safeParse(invoice)
    if (!validated.success) return result("Rejected", validated.error.issues[0].message)
    if (!customers.has(invoice.customerId)) return result("Unmatched", "No verified demo customer for this invoice.")
    const bill = invoice.source.billNo
    const known = stored.get(bill) ?? []
    if (known.length) return known.every(row => invoiceKey(row) === invoiceKey(invoice))
      ? result("Duplicate", "This exact invoice is already recorded.")
      : result("Requires review", "This bill number is already used by a different invoice record.")
    if (new Set((repeated.get(bill) ?? []).map(invoiceKey)).size > 1) {
      return result("Requires review", "Rows with this bill number disagree. No version was accepted.")
    }
    if (seen.has(bill)) return result("Duplicate", "This invoice repeats an earlier row in the batch.")
    seen.add(bill)
    return result("Ready", "Ready to import.")
  })
  const accepted = rows.filter(row => row.status === "Ready").map(row => row.invoice)
  return { reportType: "invoice" as const, rows, ...importCounts(rows), totals: summarizeInvoices(accepted),
    latestTransaction: accepted.map(invoice => invoice.source.billDate).sort().at(-1) }
}

const itemSchema = z.object({
  id: z.string().min(1), productId: z.string().min(1), quantity: z.number().positive().finite(),
  ratePaise: paise, amountPaise: paise,
})

export function previewItemImport(state: DemoState, today: string, batch?: InvoiceItem[]) {
  const seedLine = state.invoiceItems.find(item => item.source.batch === "seed")
  const fixture = demoInvoices(state, today).slice(0, 3)
  const source = batch ?? fixture.flatMap(demoImportLines)
  if (!batch && seedLine) source.push(seedLine)
  if (!batch) source.push({ ...source[0], id: "detail-sample:unverified:1", invoiceBillNo: "",
    source: { ...source[0].source, billNoA: "DEMO-UNKNOWN-A", billNoC: "DEMO-UNKNOWN-C", row: 99 } })
  const invoices = groupBy(state.invoices, invoice => invoice.source.billNo)
  const expected = new Map(fixture.map(invoice => [invoice.source.billNo, invoice.customerId]))
  const customers = new Map(state.customers.map(customer => [customer.id, customer]))
  const products = new Map(state.products.map(product => [product.id, product]))
  const known = new Map(state.invoiceItems.map(item => [item.id, item]))
  const staged = groupBy(source, item => item.id)
  const rows = source.map((item, index) => {
    const matches = invoices.get(item.invoiceBillNo) ?? []
    const invoice = matches.length === 1 ? matches[0] : undefined
    const customer = customers.get((invoice?.customerId ?? expected.get(item.invoiceBillNo)) ?? "")
    const product = products.get(item.productId)
    const result = (status: Validation["status"], message: string) => ({ item, index, invoice, customer, product, status, message })
    if (!itemSchema.safeParse(item).success) return result("Rejected", "Invalid item identifier, quantity, rate or amount.")
    if (!product) return result("Requires review", "Product reference is missing from Product Master.")
    if (matches.length > 1) return result("Requires review", "More than one invoice has the verified bill reference.")
    if (!invoice || !customer) return result("Unmatched", item.invoiceBillNo ? "Import the matching Invoice Report first." : "Unverified invoice reference.")
    if (expected.has(item.invoiceBillNo) && expected.get(item.invoiceBillNo) !== invoice.customerId) {
      return result("Requires review", "The linked invoice belongs to a different demo customer.")
    }
    const saved = known.get(item.id)
    if (saved) return JSON.stringify(saved) === JSON.stringify(item)
      ? result("Duplicate", "This source row is already recorded.")
      : result("Requires review", "This source row already has different recorded values.")
    if (new Set((staged.get(item.id) ?? []).map(row => JSON.stringify(row))).size > 1) {
      return result("Requires review", "Source rows with this identity disagree.")
    }
    known.set(item.id, item)
    return result("Ready", "Linked to a verified demo invoice.")
  })
  const accepted = rows.filter(row => row.status === "Ready")
  return { reportType: "items" as const, rows, ...importCounts(rows),
    productValue: accepted.reduce((sum, row) => sum + row.item.amountPaise, 0),
    latestTransaction: accepted.map(row => row.invoice?.source.billDate ?? "").sort().at(-1) }
}

export function importPreview(state: DemoState, today: string, type: ReportType) {
  if (type === "mobiles") return previewMobileImport(state)
  return type === "items" ? previewItemImport(state, today) : previewImport(state, today)
}

export type ImportPreview = ReturnType<typeof importPreview>

export const sampleFiles: Record<ReportType, string> = {
  invoice: "Miracle demo invoices.xlsx",
  items: "Miracle demo item details.xlsx",
  mobiles: "Demo customer mobile numbers.xlsx",
}
