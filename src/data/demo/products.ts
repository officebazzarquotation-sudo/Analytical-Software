import { DEMO_TODAY, daysBetween } from "../../domain/dates"
import { calculateAmounts } from "../../domain/financial/invoices"
import type { Invoice } from "../../domain/types"
import type { InvoiceItem, Product, ProductCategory, PurchasingNature } from "../../domain/products/types"
import { groupBy } from "../../utils/group-by"

const groups = [
  ["stationery", "Office stationery and supplies"], ["cleaning", "Housekeeping"], ["pantry", "Pantry"],
  ["printers", "Printers"], ["cartridges", "Printer cartridges"], ["refills", "Cartridge refilling"],
  ["computer", "Computer consumables"], ["boards", "Boards"], ["safety", "Safety products"],
] as const
const catalogue: [string, string, string, PurchasingNature, string | null][] = [
  ["paper", "A4 Paper", "stationery", "Recurring Consumable", "reams"],
  ["files", "Archive Files", "stationery", "Requirement-Based", "pieces"],
  ["pens", "Ballpoint Pens", "stationery", "Recurring Consumable", "packs"],
  ["cleaner", "Floor Cleaner", "cleaning", "Recurring Consumable", "litres"],
  ["towels", "Paper Hand Towels", "cleaning", "Recurring Consumable", "packs"],
  ["tea", "Assam Tea", "pantry", "Recurring Consumable", "kg"],
  ["cups", "Paper Cups", "pantry", "Usage-Based Consumable", "packs"],
  ["printer", "Desktop Laser Printer", "printers", "Durable", "pieces"],
  ["toner", "Black Toner Cartridge", "cartridges", "Usage-Based Consumable", "pieces"],
  ["colour-toner", "Colour Toner Cartridge", "cartridges", "Usage-Based Consumable", "pieces"],
  ["refill", "Cartridge Refilling", "refills", "Recurring Service", "services"],
  ["keyboard", "USB Keyboard", "computer", "Replacement-Based", "pieces"],
  ["cable", "Printer Cable", "computer", "Requirement-Based", "pieces"],
  ["board", "Magnetic Whiteboard", "boards", "Durable", "pieces"],
  ["board-marker", "Whiteboard Markers", "boards", "Recurring Consumable", "packs"],
  ["gloves", "Protective Gloves", "safety", "Recurring Consumable", "pairs"],
  ["helmet", "Safety Helmet", "safety", "Replacement-Based", "pieces"],
  ["sign", "Floor Safety Sign", "safety", "Unclassified", null],
]

function line(invoice: Invoice, productId: string, quantity: number, amountPaise: number, batch: string, row: number): InvoiceItem {
  const billNo = invoice.source.billNo
  return {
    id: batch + ":" + billNo + ":" + row, invoiceBillNo: billNo, productId, quantity,
    ratePaise: Math.round(amountPaise / quantity), amountPaise,
    source: { billNoA: billNo, billNoC: billNo, ri: "", row, batch },
  }
}

export function demoProductData(invoices: Invoice[]) {
  const categories: ProductCategory[] = groups.map(([id, name]) => ({ id, name }))
  const products: Product[] = catalogue.map(([id, name, categoryId, nature, unit]) => ({
    id, name, normalizedName: name.toLowerCase(), categoryId, nature, unit, active: true,
  }))
  const invoicesByCustomer = groupBy(invoices.filter(inv => /^DEMO-\d+$/.test(inv.source.billNo)), inv => inv.customerId)
  const invoiceItems = [...invoicesByCustomer.values()].flatMap(entries =>
    [...entries].sort((a, b) => a.source.billDate.localeCompare(b.source.billDate)).flatMap((invoice, index) => {
      const account = Number(invoice.customerId.slice(3))
      const age = daysBetween(invoice.source.billDate, DEMO_TODAY)
      const recurring = ["paper", "cleaner", "tea", "toner", "refill", "gloves"]
      const mixed = ["files", "towels", "cups", "printer", "colour-toner", "keyboard", "cable", "board", "board-marker", "helmet", "sign", "pens"]
      const anchor = account === 1 ? "cleaner" : recurring[account % recurring.length]
      const assortment = account === 1 ? mixed.filter(id => id !== "pens" && id !== "files") : mixed
      const secondary = account === 1 && age >= 90 && index % 4 === 0
        ? "paper"
        : assortment[(account * 3 + Math.floor(index / 3)) % assortment.length]
      const gross = calculateAmounts(invoice.source).gross
      const secondAmount = Math.round(gross * (account === 1 && secondary === "paper" ? 0.55 : 0.36))
      return [
        line(invoice, anchor, anchor === "tea" || anchor === "cleaner" ? (index % 8 === 0 ? 24.75 : 5.25) : 2 + index % 7, gross - secondAmount, "seed", 1),
        line(invoice, secondary, ["printer", "board", "helmet", "keyboard", "sign"].includes(secondary) ? 1 : 2 + index % 4,
          secondAmount, "seed", 2),
      ]
    }))
  return { categories, products, invoiceItems, coverage: { invoice: DEMO_TODAY, items: DEMO_TODAY } }
}

// The demo explicitly links rows to synthetic invoice IDs. Raw report columns are kept independently.
export function demoImportLines(invoice: Invoice) {
  const id = invoice.source.billNo
  const products = id.endsWith("001") ? ["cleaner", "towels"] : id.endsWith("002") ? ["tea", "cups"] : ["gloves", "helmet"]
  const gross = calculateAmounts(invoice.source).gross
  const first = Math.round(gross / 2)
  const second = Math.round(gross / 4)
  return [
    line(invoice, products[0], products[0] === "gloves" ? 4 : 4.75, first, "detail-sample", 1),
    line(invoice, products[0], products[0] === "gloves" ? 2 : 1.25, second, "detail-sample", 2),
    line(invoice, products[1], 1, gross - first - second, "detail-sample", 3),
  ]
}
