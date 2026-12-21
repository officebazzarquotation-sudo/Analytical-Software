import { utils, write } from "xlsx"
import { invoiceColumns } from "../src/domain/financial/invoices"

export const compactColumns = invoiceColumns.filter(name => !["PO No.", "PO Date", "Cess Amount"].includes(name))
export const itemColumns = ["Bill No", "Bill Date", "Bill No", "Product Name", "R/I", "Qty", "Rate", "Product Amount"]
export const fictionalParty = "Juniper Field Supplies"
export const fictionalProduct = "Alder Postal Sleeves"
export const reportIntro = ["Fictional Company", "42 Sample Road", "", "", "Miracle Report", "Period: 01/11/2026 to 30/11/2026"].map(line => [line])
export const serial = (date: string) => (Date.parse(date) - Date.UTC(1899, 11, 30)) / 86_400_000

export function invoiceCells(columns: string[], bill: string | number, date: string | number = "15/11/2026", net = 124.12) {
  const values: Record<string, string | number> = {
    "PO No.": "PO-X7", "PO Date": "11/11/2026", "Bill Date": date, "Bill No": bill, "C/D": "Debit", "Party Name": fictionalParty,
    "City Name": "Pune", "Party GSTIN No": "", "GST Assessable Amount": 100, "State/UT Tax Amount": 5.005,
    "Central Tax Amount": 5.005, "Integrated Tax Amount": "", "Cess Amount": 0.01, "Bill Amount": net,
  }
  return columns.map(column => values[column])
}

export function excel(sheets: Record<string, (string | number | null)[][]>, extension: "xlsx" | "xls") {
  const workbook = utils.book_new()
  for (const [name, records] of Object.entries(sheets)) {
    const sheet = utils.aoa_to_sheet(records)
    if (records[6]?.[3] === "Product Name") sheet["!merges"] = [utils.decode_range("A8:H8")]
    const header = records[6]?.indexOf("Bill No") ?? -1
    if (header >= 0 && typeof records[7]?.[header] === "number") {
      sheet[utils.encode_cell({ r: 7, c: header })].z = "00000"
    }
    utils.book_append_sheet(workbook, sheet, name)
  }
  return write(workbook, { type: "buffer", bookType: extension === "xls" ? "biff8" : "xlsx" }) as Buffer
}
