import { createDemoState, demoMobileNumbers } from "../../data/demo/seed"
import { demoProductData } from "../../data/demo/products"
import { businessToday } from "../../domain/dates"
import { followUpSchema, mobileNumbersSchema } from "../../domain/follow-ups/follow-ups"
import type { DemoState } from "../../domain/types"
import { PURCHASING_NATURES, unclassifiedCategory } from "../../domain/products/types"
import { importPreview, sampleFiles } from "../../services/imports"
import { mobileImportUpdates } from "../../services/mobile-import"
import { customerOverview } from "../../services/selectors"
import type { DemoRepository, MobileEdit } from "../demo-repository"

export const STORAGE_KEY = "ob-analytical-software:demo:v1"
type LegacyState = Omit<DemoState, "version" | "products" | "categories" | "invoiceItems" | "coverage" | "imports">
  & { version: 1; imports: Omit<DemoState["imports"][number], "reportType">[] }

export function createLocalRepository(storage: Pick<Storage, "getItem" | "setItem">, clock = businessToday, mode: "demo" | "live" = "demo"): DemoRepository {
  function read(): DemoState {
    const saved = storage.getItem(STORAGE_KEY)
    if (!saved) {
      if (mode === "live") throw new Error("The local workspace data is unavailable.")
      return createDemoState()
    }

    try {
      const state = JSON.parse(saved) as DemoState | LegacyState
      if (mode === "live" && (state.version !== 2 || state.mode !== "live")) throw new Error()
      if ((state.version !== 1 && state.version !== 2) || !Array.isArray(state.invoices) || !Array.isArray(state.customers)
        || !Array.isArray(state.followUps) || !Array.isArray(state.imports)
        || !Array.isArray(state.readNotifications) || !state.settings) throw new Error()
      const customers = state.customers.map(customer => {
        if (customer.mobileNumbers !== undefined) return customer
        const match = /^ob-(\d+)$/.exec(customer.id)
        return { ...customer, mobileNumbers: match ? demoMobileNumbers(Number(match[1]) - 1) : [] }
      })
      if (state.version === 1) return {
        ...state, customers, ...demoProductData(state.invoices), version: 2,
        imports: state.imports.map(item => ({ ...item, reportType: "invoice" })),
      }
      if (!Array.isArray(state.products) || !Array.isArray(state.categories) || !Array.isArray(state.invoiceItems)
        || typeof state.coverage?.invoice !== "string" || typeof state.coverage.items !== "string"
        || (mode === "live" && state.mode !== "live") || (mode === "demo" && state.mode === "live")) throw new Error()
      return { ...state, customers }
    } catch {
      throw new Error(mode === "live" ? "The local workspace data could not be read." :
        "The saved demo data could not be read. Reset the demo to restore the sample data.")
    }
  }

  function write(state: DemoState) {
    storage.setItem(STORAGE_KEY, JSON.stringify(state))
    return state
  }

  function updateMobiles(state: DemoState, customerId: string, edit: MobileEdit) {
    const customer = state.customers.find(row => row.id === customerId)
    if (!customer) throw new Error("Customer was not found.")
    if (JSON.stringify(customer.mobileNumbers ?? []) !== JSON.stringify(edit.before)) {
      throw new Error("The mobile numbers changed. Close and reopen the editor to refresh them.")
    }
    const mobileNumbers = mobileNumbersSchema.parse(edit.after)
    return state.customers.map(row => row.id === customerId ? { ...row, mobileNumbers } : row)
  }

  return {
    async load() { return read() },
    async saveFollowUp(customerId, purchaseDate, input, expectedReasonIds, mobileEdit, submissionId) {
      const state = read()
      const id = "follow-up-" + (submissionId ?? state.followUps.length + 1)
      if (submissionId) {
        const committed = state.followUps.find(event => event.id === id)
        if (committed?.customerId === customerId) return state
        if (committed) throw new Error("This follow-up submission ID is already in use.")
      }
      if (!state.customers.some(entry => entry.id === customerId)) throw new Error("Customer was not found.")
      const customers = mobileEdit ? updateMobiles(state, customerId, mobileEdit) : state.customers
      const today = clock()
      const data = followUpSchema(today).parse(input)
      const { activity, followUp } = customerOverview(state, today).find(row => row.customer.id === customerId)!
      if (activity.last !== purchaseDate) throw new Error("This customer has a newer purchase. Close and reopen the follow-up to refresh it.")
      const reasonIds = followUp.reasons.map(reason => reason.id)
      if (expectedReasonIds && expectedReasonIds.slice().sort().join(",") !== followUp.allReasons.map(reason => reason.id).sort().join(",")) {
        throw new Error("This customer’s purchase recommendations changed. Close and reopen the follow-up to refresh it.")
      }
      const taskId = followUp.tab === "completed" ? id : followUp.currentInteraction?.taskId ?? followUp.attemptId ?? id
      const followUps = [...state.followUps, {
        ...data, id, taskId, createdAt: new Date().toISOString(), customerId, purchaseDate: activity.last, reasonIds,
      }]
      return write({ ...state, customers, followUps })
    },
    async saveCustomerMobiles(customerId, edit) {
      const state = read()
      return write({ ...state, customers: updateMobiles(state, customerId, edit) })
    },
    async previewImport(type = "invoice") {
      if (mode === "live") throw new Error("Sample imports are disabled for the local workspace.")
      return importPreview(read(), clock(), type)
    },
    async confirmImport(type = "invoice", review) {
      if (mode === "live") throw new Error("Sample imports are disabled for the local workspace.")
      const state = read()
      const preview = importPreview(state, clock(), type)
      if (review && JSON.stringify(preview) !== JSON.stringify(review.preview)) {
        throw new Error("Records changed since the preview. Run Simulate Import again to review the current results.")
      }
      const updates = preview.reportType === "mobiles" ? mobileImportUpdates(preview, review?.replacements ?? []) : []
      const added = preview.reportType === "mobiles" ? updates.length : preview.added
      if (!added) throw new Error(type === "items" ? "There are no verified new item lines to import." :
        type === "mobiles" ? "There are no mobile numbers ready to save." : "There are no new invoices to import.")
      const replacements = added - preview.added
      const imports = [{
        id: "import-" + (state.imports.length + 1),
        fileName: sampleFiles[type], importedAt: new Date().toISOString(), reportType: type,
        total: preview.total, added, duplicates: preview.duplicates, rejected: preview.rejected,
        unmatched: preview.unmatched, review: preview.review - replacements, replacements,
        coverageThrough: preview.reportType === "mobiles" ? undefined : state.coverage[preview.reportType],
        latestTransaction: preview.reportType === "mobiles" ? undefined : preview.latestTransaction,
      }, ...state.imports]
      if (preview.reportType === "invoice") {
        return write({ ...state, imports, invoices: [...state.invoices, ...preview.rows.filter(row => row.status === "Ready").map(row => row.invoice)] })
      }
      if (preview.reportType === "items") {
        return write({ ...state, imports, invoiceItems: [...state.invoiceItems, ...preview.rows.filter(row => row.status === "Ready").map(row => row.item)] })
      }
      const byCustomer = new Map(updates.map(row => [row.customer!.id, row.proposed]))
      const customers = state.customers.map(customer => byCustomer.has(customer.id)
        ? { ...customer, mobileNumbers: byCustomer.get(customer.id)! } : customer)
      return write({ ...state, imports, customers })
    },
    async saveProduct(productId, categoryId, nature, rates) {
      const state = read()
      if (!state.products.some(product => product.id === productId)) throw new Error("Product was not found.")
      if (!(categoryId === unclassifiedCategory.id || state.categories.some(category => category.id === categoryId)) || !PURCHASING_NATURES.includes(nature)) {
        throw new Error("Choose a valid product category and purchasing nature.")
      }
      if (rates) {
        for (const [label, value] of [["Standard rate", rates.standardRatePaise], ["MRP", rates.mrpPaise]] as const) {
          if (value !== undefined && value !== null && (!Number.isSafeInteger(value) || value < 0)) {
            throw new Error(`${label} must be a non-negative amount.`)
          }
        }
      }
      return write({
        ...state,
        products: state.products.map(product => product.id === productId ? {
          ...product,
          categoryId,
          nature,
          ...(rates ? {
            standardRatePaise: rates.standardRatePaise !== undefined ? rates.standardRatePaise : (product.standardRatePaise ?? null),
            mrpPaise: rates.mrpPaise !== undefined ? rates.mrpPaise : (product.mrpPaise ?? null),
            rateUpdatedAt: new Date().toISOString(),
          } : {}),
        } : product),
      })
    },
    async saveSettings(settings) { return write({ ...read(), settings }) },
    async markNotificationsRead(ids) {
      const state = read()
      return write({ ...state, readNotifications: [...new Set([...state.readNotifications, ...ids])] })
    },
    async reset() {
      if (mode === "live") throw new Error("The live workspace cannot be reset to sample data.")
      return write(createDemoState())
    },
  }
}
