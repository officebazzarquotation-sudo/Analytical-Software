import { createDemoState } from "../../data/demo/seed"
import { demoProductData } from "../../data/demo/products"
import { businessToday } from "../../domain/dates"
import { followUpSchema } from "../../domain/follow-ups/follow-ups"
import type { DemoState } from "../../domain/types"
import { PURCHASING_NATURES } from "../../domain/products/types"
import { previewImport, previewItemImport } from "../../services/imports"
import { customerOverview } from "../../services/selectors"
import type { DemoRepository } from "../demo-repository"

export const STORAGE_KEY = "ob-analytical-software:demo:v1"
type LegacyState = Omit<DemoState, "version" | "products" | "categories" | "invoiceItems" | "coverage" | "imports">
  & { version: 1; imports: Omit<DemoState["imports"][number], "reportType">[] }

export function createLocalRepository(storage: Pick<Storage, "getItem" | "setItem">, clock = businessToday): DemoRepository {
  function read(): DemoState {
    const saved = storage.getItem(STORAGE_KEY)
    if (!saved) return createDemoState()

    try {
      const state = JSON.parse(saved) as DemoState | LegacyState
      if ((state.version !== 1 && state.version !== 2) || !Array.isArray(state.invoices) || !Array.isArray(state.customers)
        || !Array.isArray(state.followUps) || !Array.isArray(state.imports)
        || !Array.isArray(state.readNotifications) || !state.settings) throw new Error()
      if (state.version === 1) return {
        ...state, ...demoProductData(state.invoices), version: 2,
        imports: state.imports.map(item => ({ ...item, reportType: "invoice" })),
      }
      if (!Array.isArray(state.products) || !Array.isArray(state.categories) || !Array.isArray(state.invoiceItems)
        || !state.coverage?.invoice || !state.coverage.items) throw new Error()
      return state
    } catch {
      throw new Error("The saved demo data could not be read. Reset the demo to restore the sample data.")
    }
  }

  function write(state: DemoState) {
    storage.setItem(STORAGE_KEY, JSON.stringify(state))
    return state
  }

  return {
    async load() { return read() },
    async saveFollowUp(customerId, purchaseDate, input, expectedReasonIds) {
      const state = read()
      if (!state.customers.some(customer => customer.id === customerId)) throw new Error("Customer was not found.")
      const today = clock()
      const data = followUpSchema(today).parse(input)
      const { activity, followUp } = customerOverview(state, today).find(row => row.customer.id === customerId)!
      if (activity.last !== purchaseDate) throw new Error("This customer has a newer purchase. Close and reopen the follow-up to refresh it.")
      const reasonIds = followUp.reasons.map(reason => reason.id)
      if (expectedReasonIds && expectedReasonIds.slice().sort().join(",") !== followUp.allReasons.map(reason => reason.id).sort().join(",")) {
        throw new Error("This customer’s purchase recommendations changed. Close and reopen the follow-up to refresh it.")
      }
      const id = "follow-up-" + (state.followUps.length + 1)
      const followUps = [...state.followUps, { ...data, id, customerId, purchaseDate: activity.last, reasonIds }]
      return write({ ...state, followUps })
    },
    async previewImport(type = "invoice") {
      const state = read()
      return type === "items" ? previewItemImport(state, clock()) : previewImport(state, clock())
    },
    async confirmImport(type = "invoice") {
      const state = read()
      const preview = type === "items" ? previewItemImport(state, clock()) : previewImport(state, clock())
      if (!preview.added) throw new Error(type === "items" ? "There are no verified new item lines to import." : "There are no new invoices to import.")
      const imports = [{
        id: "import-" + (state.imports.length + 1),
        fileName: type === "items" ? "Miracle demo item details.xlsx" : "Miracle demo invoices.xlsx", importedAt: new Date().toISOString(),
        reportType: type,
        added: preview.added, duplicates: preview.duplicates, rejected: preview.rejected,
      }, ...state.imports]
      return preview.reportType === "invoice"
        ? write({ ...state, imports, invoices: [...state.invoices, ...preview.rows.filter(row => row.status === "Ready").map(row => row.invoice)] })
        : write({ ...state, imports, invoiceItems: [...state.invoiceItems, ...preview.rows.filter(row => row.status === "Ready").map(row => row.item)] })
    },
    async saveProduct(productId, categoryId, nature) {
      const state = read()
      if (!state.products.some(product => product.id === productId)) throw new Error("Product was not found.")
      if (!state.categories.some(category => category.id === categoryId) || !PURCHASING_NATURES.includes(nature)) {
        throw new Error("Choose a valid product category and purchasing nature.")
      }
      return write({ ...state, products: state.products.map(product => product.id === productId ? { ...product, categoryId, nature } : product) })
    },
    async saveSettings(settings) { return write({ ...read(), settings }) },
    async markNotificationsRead(ids) {
      const state = read()
      return write({ ...state, readNotifications: [...new Set([...state.readNotifications, ...ids])] })
    },
    async reset() { return write(createDemoState()) },
  }
}
