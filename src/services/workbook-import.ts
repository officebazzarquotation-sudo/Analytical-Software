import { randomUUID } from "node:crypto"
import { invoiceColumns } from "../domain/financial/invoices"
import { unclassifiedCategory, type InvoiceItem, type Product, type TransactionReportType } from "../domain/products/types"
import type { Customer, DemoState, ImportRecord, Invoice, InvoiceSource } from "../domain/types"
import type { WorkbookCell, WorkbookOutcome, WorkbookPreview, WorkbookSheet } from "./workbook-types"

const itemHeaders = ["bill no", "bill date", "bill no", "product name", "r/i", "qty", "rate", "product amount"]
const optional = new Set(["po no", "po date", "cess amount"])
const text = (value?: WorkbookCell) => String(value ?? "").trim()
const key = (value?: WorkbookCell) => text(value).replace(/\s+/g, " ").toLowerCase()
const header = (value?: WorkbookCell) => key(value).replace(/\.$/, "")
const required = invoiceColumns.map(header).filter(name => !optional.has(name))
const totalLabel = /^(?:(?:grand|customer|party|report|sub)\s*)?total\s*:?$/i
const invalid = (message: string): never => { throw new Error(message) }

function day(value: WorkbookCell | undefined, date1904: boolean) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const serial = Math.floor(value)
    if (serial < (date1904 ? 0 : 1) || serial > 2_958_000 || (!date1904 && serial === 60)) return ""
    return new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : serial < 60 ? 31 : 30)
      + serial * 86400000).toISOString().slice(0, 10)
  }
  const valueText = text(value)
  const indian = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(valueText)
  const iso = indian ? indian[3] + "-" + indian[2].padStart(2, "0") + "-" + indian[1].padStart(2, "0") : valueText
  if (!/^\d{4}-\d\d-\d\d$/.test(iso)) return ""
  const date = new Date(iso + "T00:00:00Z")
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === iso ? iso : ""
}

function number(value?: WorkbookCell) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN
  const source = text(value)
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(source)) return NaN
  return Number(source.replaceAll(",", ""))
}

function money(value: WorkbookCell | undefined, field: string, blank: number | null | undefined = undefined) {
  if (!text(value) && blank !== undefined) return blank
  const amount = number(value)
  const [digits, exponent = "0"] = String(amount).split("e")
  const paise = Math.round(Number(digits + "e" + (Number(exponent) + 2)))
  if (!Number.isSafeInteger(paise) || amount < 0) invalid(field + " must be a valid nonnegative amount.")
  return paise
}

function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const previous = map.get(key)
  if (previous) previous.push(value)
  else map.set(key, [value])
}

function counts(values: string[]) {
  const result = new Map<string, number>()
  for (const value of values) result.set(value, (result.get(value) ?? 0) + 1)
  return result
}

type Row = WorkbookPreview["sample"][number]
type ItemCandidate = Omit<InvoiceItem, "id" | "productId"> & { product: string }

function itemKey(item: ItemCandidate) {
  return JSON.stringify([key(item.product), item.quantity, item.ratePaise, item.amountPaise,
    item.source.billNoA, item.source.billNoC, key(item.source.ri)])
}

function invoiceKey(source: InvoiceSource) {
  return JSON.stringify([source.billDate, source.billNo, key(source.partyName), source.poNo, source.poDate, source.rawPoDate ?? "",
    key(source.cd), key(source.cityName), key(source.partyGstinNo), source.gstAssessableAmount, source.stateTaxAmount ?? 0,
    source.centralTaxAmount ?? 0, source.integratedTaxAmount ?? 0, source.cessAmount, source.billAmount])
}

export function planWorkbook(state: DemoState, sheets: WorkbookSheet[], type: TransactionReportType, today: string) {
  const batch = "excel-" + randomUUID()
  const preview: WorkbookPreview = { token: batch, sheets: sheets.map(sheet => sheet.name), skipped: [], ranges: [], warnings: [],
    counts: { total: 0, added: 0, duplicate: 0, changed: 0, invalid: 0, unmatched: 0, ignored: 0 }, sample: [], issues: [] }
  const accountMap = new Map<string, Customer[]>()
  const invoiceMap = new Map<string, Invoice[]>()
  const previousItems = new Map<string, InvoiceItem[]>()
  const productByName = new Map<string, Product[]>()
  const productById = new Map(state.products.map(product => [product.id, product]))
  for (const customer of state.customers) append(accountMap, key(customer.name), customer)
  for (const invoice of state.invoices) append(invoiceMap, invoice.source.billNo, invoice)
  for (const item of state.invoiceItems) append(previousItems, item.invoiceBillNo, item)
  for (const product of state.products) append(productByName, key(product.name), product)
  const newCustomers: Customer[] = [], newInvoices: Invoice[] = [], newProducts: Product[] = [], newItems: InvoiceItem[] = []
  const duplicateRefs = new Set<string>()
  const incomingInvoices = new Map<string, { source: InvoiceSource; row: Row }[]>()
  const incomingItems = new Map<string, Map<number, { row: Row; item: ItemCandidate }[]>>()
  let latestTransaction = ""

  function issue(row: Pick<Row, "sheet" | "row">, outcome: WorkbookOutcome, reason: string) {
    preview.issues.push({ sheet: row.sheet, row: row.row, outcome, reason })
  }
  function accept(row: Row) {
    preview.counts.added++
    if (preview.sample.length < 15) preview.sample.push(row)
    if (row.day > latestTransaction) latestTransaction = row.day
  }

  sheets.forEach((sheet, index) => {
    const headerIndex = sheet.rows.findIndex(({ cells }) => {
      const names = cells.map(header)
      return type === "invoice" ? required.every(name => names.includes(name)) :
        itemHeaders.every((name, column) => names[column] === name)
    })
    if (headerIndex < 0) {
      preview.skipped.push({ sheet: sheet.name, reason: sheet.rows.length ? "Required report headers were not found." : "Empty worksheet." })
      return
    }
    const headers = sheet.rows[headerIndex].cells.map(header)
    if (type === "invoice" && invoiceColumns.map(header).some(name => headers.indexOf(name) !== headers.lastIndexOf(name))) {
      preview.skipped.push({ sheet: sheet.name, reason: "The worksheet repeats an invoice header." })
      return
    }
    const datePattern = /\b(?:\d{4}-\d\d-\d\d|\d{1,2}[/-]\d{1,2}[/-]\d{4})\b/g
    const reported = sheet.rows.slice(0, headerIndex).map(row => row.cells.map(text).join(" ").match(datePattern))
      .findLast(dates => dates?.length === 2)
    const from = reported ? day(reported[0], false) : ""
    const to = reported ? day(reported[1], false) : ""
    if (reported && (!from || !to || from > to)) {
      preview.skipped.push({ sheet: sheet.name, reason: "The declared report date range is invalid." })
      return
    }
    if (from && to) preview.ranges.push({ sheet: sheet.name, from, to, basis: "Declared" })
    else preview.warnings.push(sheet.name + ": no declared report date range. Coverage cannot be inferred.")
    let party = ""
    let firstDay = "", lastDay = ""
    preview.counts.ignored += sheet.rows.at(-1)!.row - sheet.rows.length + headerIndex + 1
    const indexByHeader = new Map(headers.map((name, column) => [name, column]))
    for (const record of sheet.rows.slice(headerIndex + 1)) {
      const { cells } = record
      const get = (name: string) => cells[indexByHeader.get(name) ?? -1]
      const bill = text(type === "invoice" ? get("bill no") : cells[0])
      const billDate = type === "invoice" ? get("bill date") : cells[1]
      const isTotal = !text(billDate) && ((!bill && cells.some(value => totalLabel.test(text(value)))) || totalLabel.test(bill))
      const isRepeatedHeader = type === "invoice" ? required.every(name => header(get(name)) === name) :
        itemHeaders.every((name, column) => header(cells[column]) === name)
      if (isTotal || isRepeatedHeader) { preview.counts.ignored++; continue }
      if (type === "items" && bill && cells.slice(1).every(value => !text(value))) {
        party = bill
        preview.counts.ignored++
        continue
      }
      preview.counts.total++
      const sourceRow: Row = { sheet: sheet.name, row: record.row, bill, day: day(billDate, sheet.date1904), detail: "" }
      try {
        if (!bill || bill === "#INVALID_CELL" || !sourceRow.day || sourceRow.day > today) invalid("Bill number or bill date is missing or invalid.")
        if (from && (sourceRow.day < from || sourceRow.day > to)) invalid("Bill date is outside the declared report period.")
        if (!firstDay || sourceRow.day < firstDay) firstDay = sourceRow.day
        if (sourceRow.day > lastDay) lastDay = sourceRow.day
        if (type === "invoice") {
          const partyName = text(get("party name")).replace(/\s+/g, " ")
          const cd = text(get("c/d"))
          if (!partyName || partyName === "#INVALID_CELL") invalid("Party Name is missing or invalid.")
          if (key(cd) !== "debit") invalid("C/D is outside the verified Debit mapping.")
          const stateTaxAmount = money(get("state/ut tax amount"), "State/UT tax", null)
          const centralTaxAmount = money(get("central tax amount"), "Central tax", null)
          const integratedTaxAmount = money(get("integrated tax amount"), "Integrated tax", null)
          const tax = (stateTaxAmount ?? 0) + (centralTaxAmount ?? 0) + (integratedTaxAmount ?? 0)
          const poDate = day(get("po date"), sheet.date1904)
          const source: InvoiceSource = {
            billDate: sourceRow.day, billNo: bill, partyName, cd, poDate, poNo: text(get("po no")),
            ...(text(get("po date")) && !poDate ? { rawPoDate: text(get("po date")) } : {}),
            cityName: text(get("city name")), partyGstinNo: text(get("party gstin no")),
            gstAssessableAmount: money(get("gst assessable amount"), "GST Assessable Amount", tax ? undefined : 0)!,
            stateTaxAmount, centralTaxAmount, integratedTaxAmount,
            cessAmount: money(get("cess amount"), "Cess Amount", 0)!,
            billAmount: money(get("bill amount"), "Bill Amount")!,
          }
          append(incomingInvoices, bill, { source, row: { ...sourceRow, detail: partyName } })
        } else {
          const [,, billC, name, flag, qty, rate, amount] = cells
          const product = text(name).replace(/\s+/g, " "), quantity = number(qty)
          if (!party || !product || product === "#INVALID_CELL" || !Number.isFinite(quantity) || quantity <= 0)
            invalid("Customer heading, product or positive quantity is missing or invalid.")
          const ratePaise = money(rate, "Rate")!, amountPaise = money(amount, "Product Amount")!
          const billNoC = text(billC), ri = text(flag)
          if (ri !== "I") { issue(sourceRow, "Unmatched", "R/I is outside the verified I mapping."); continue }
          const invoices = invoiceMap.get(bill)
          const match = invoices?.length === 1 ? invoices[0].source : undefined
          if (bill !== billNoC || !match || match.billDate !== sourceRow.day || key(party) !== key(match.partyName)) {
            issue(sourceRow, "Unmatched", "Both bill references, bill date and customer heading must agree with one saved invoice.")
            continue
          }
          if ((productByName.get(key(product))?.length ?? 0) > 1) {
            issue(sourceRow, "Unmatched", "More than one saved product has this exact normalized name.")
            continue
          }
          const bySheet = incomingItems.get(bill) ?? new Map()
          append(bySheet, index, { row: { ...sourceRow, detail: product }, item: { invoiceBillNo: bill, product, quantity, ratePaise,
            amountPaise, source: { billNoA: bill, billNoC, ri, row: record.row, batch, billDate: sourceRow.day, sheet: index + 1 } } })
          incomingItems.set(bill, bySheet)
        }
      } catch (error) {
        issue(sourceRow, "Invalid", error instanceof Error ? error.message : "Invalid transaction.")
      }
    }
    if (!from && firstDay) preview.ranges.push({ sheet: sheet.name, from: firstDay, to: lastDay, basis: "Observed" })
  })

  for (const [bill, group] of incomingInvoices) {
    const first = group[0]
    const fingerprint = invoiceKey(first.source)
    const saved = invoiceMap.get(bill)
    if (group.some(entry => invoiceKey(entry.source) !== fingerprint) || (saved && (saved.length !== 1 || invoiceKey(saved[0].source) !== fingerprint))) {
      for (const entry of group) issue(entry.row, "Changed", "Bill number is reused or its saved invoice values differ.")
      continue
    }
    if (!saved) {
      const party = key(first.source.partyName)
      const matches = accountMap.get(party)
      if (matches && matches.length !== 1) {
        for (const entry of group) issue(entry.row, "Unmatched", "More than one customer has this exact normalized name.")
        continue
      }
      const customer = matches?.[0] ?? { id: randomUUID(), name: first.source.partyName, city: first.source.cityName, mobileNumbers: [] }
      if (!matches) { newCustomers.push(customer); accountMap.set(party, [customer]) }
      newInvoices.push({ customerId: customer.id, source: first.source, importBatch: batch })
      accept(first.row)
    }
    if (saved) duplicateRefs.add(bill)
    for (const entry of group.slice(saved ? 0 : 1)) issue(entry.row, "Duplicate", "The same invoice is already saved or selected.")
  }

  for (const [bill, bySheet] of incomingItems) {
    const groups = [...bySheet.values()]
    const saved = previousItems.get(bill)
    const savedByKey = new Map<string, InvoiceItem[]>()
    for (const item of saved ?? []) append(savedByKey, itemKey({ ...item, product: productById.get(item.productId)?.name ?? "" }), item)
    const baseline = saved ? new Map([...savedByKey].map(([fingerprint, items]) => [fingerprint, items.length])) :
      counts(groups[0].map(({ item }) => itemKey(item)))
    const agrees = groups.every(group => {
      const incoming = counts(group.map(({ item }) => itemKey(item)))
      return (saved || incoming.size === baseline.size) && [...incoming].every(([fingerprint, quantity]) =>
        saved ? quantity <= (baseline.get(fingerprint) ?? 0) : quantity === baseline.get(fingerprint))
    })
    if (!agrees) {
      for (const group of groups) for (const entry of group) issue(entry.row, "Changed", "Item lines differ for an invoice already represented in this workspace or workbook.")
      continue
    }
    if (saved) for (const group of groups) {
      for (const fingerprint of new Set(group.map(({ item }) => itemKey(item)))) {
        // Identical saved rows have no distinguishing source identity in the new workbook.
        for (const item of savedByKey.get(fingerprint)!) duplicateRefs.add(item.id)
      }
    }
    if (!saved) for (const { item: candidate, row } of groups[0]) {
      const { product: name, ...item } = candidate
      const normalizedName = key(name)
      let product = productByName.get(normalizedName)?.[0]
      if (!product) {
        product = { id: randomUUID(), name, normalizedName, categoryId: unclassifiedCategory.id, nature: "Unclassified", unit: null, active: true }
        newProducts.push(product)
        productByName.set(normalizedName, [product])
      }
      newItems.push({ ...item, id: randomUUID(), productId: product.id })
      accept(row)
    }
    for (const group of groups.slice(saved ? 0 : 1)) for (const entry of group)
      issue(entry.row, "Duplicate", "This invoice’s matching item lines are already saved or selected.")
  }
  for (const entry of preview.issues) {
    if (entry.outcome === "Duplicate") preview.counts.duplicate++
    else if (entry.outcome === "Changed") preview.counts.changed++
    else if (entry.outcome === "Unmatched") preview.counts.unmatched++
    else preview.counts.invalid++
  }
  const ranges = [...preview.ranges].sort((a, b) => a.from.localeCompare(b.from))
  const prior = state.imports.filter(run => run.reportType === type).flatMap(run =>
    run.workbook?.ranges ?? (run.reportedFrom && run.reportedTo ? [{ from: run.reportedFrom, to: run.reportedTo }] : []))
  if (state.coverage[type]) prior.push({ from: state.coverageStart?.[type] ?? state.coverage[type], to: state.coverage[type] })
  let previousEnd = ""
  for (const range of ranges) {
    if ((previousEnd && range.from <= previousEnd) || prior.some(period => range.from <= period.to && range.to >= period.from))
      preview.warnings.push(range.sheet + ": report dates overlap a selected sheet or existing import/coverage.")
    const precedingEnd = prior.reduce((end, period) => period.from < range.from && period.to > end ? period.to : end, previousEnd)
    if (precedingEnd && (Date.parse(range.from) - Date.parse(precedingEnd)) / 86400000 > 1)
      preview.warnings.push(range.sheet + ": there is a gap since the preceding selected or recorded report period.")
    if (range.to > previousEnd) previousEnd = range.to
  }
  preview.warnings.push("Confirmed coverage stays unchanged. Review gaps and excluded records separately.")
  const { counts: tally } = preview
  const result: ImportRecord = { id: batch, reportType: type, fileName: type === "invoice" ? "Miracle Invoice Report" : "Miracle Partywise/Itemwise Detail Report",
    importedAt: "", total: tally.total, added: tally.added, duplicates: tally.duplicate, rejected: tally.invalid, unmatched: tally.unmatched,
    duplicateRefs: [...duplicateRefs],
    review: tally.changed, reportedFrom: ranges[0]?.from, reportedTo: previousEnd || undefined, latestTransaction: latestTransaction || undefined,
    workbook: { sheets: preview.sheets, skipped: preview.skipped, ranges: preview.ranges, ignored: tally.ignored, issues: preview.issues,
      status: tally.added === tally.total && !preview.skipped.length ? "Completed" : "Partially accepted" } }
  return { preview, result, newCustomers, newInvoices, newProducts, newItems }
}

export function applyWorkbook(state: DemoState, plan: ReturnType<typeof planWorkbook>, importedAt: string): DemoState {
  if (!plan.result.added) invalid("There are no eligible records to import.")
  return { ...state, customers: [...state.customers, ...plan.newCustomers], invoices: [...state.invoices, ...plan.newInvoices],
    products: [...state.products, ...plan.newProducts], invoiceItems: [...state.invoiceItems, ...plan.newItems],
    categories: plan.newProducts.length && !state.categories.some(category => category.id === unclassifiedCategory.id)
      ? [...state.categories, unclassifiedCategory] : state.categories,
    imports: [{ ...plan.result, importedAt }, ...state.imports] }
}
