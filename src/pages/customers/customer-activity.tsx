import { Download } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { Field, Panel, Select, Status } from "@/components/common"
import { Button } from "@/components/ui/button"
import { DataTable } from "@/components/tables/data-table"
import { daysBetween, formatDays } from "@/domain/dates"
import { cycleLabel } from "@/domain/customer-activity/activity"
import type { CustomerOverview } from "@/services/selectors"
import { customerActivityExplanation, customerActivityLabel } from "@/services/customer-report"
import { ProductActivityTable, timingAvailable, type ProductActivityRow } from "@/pages/products/product-activity"
import { exportProductActivity } from "@/pages/products/product-export"

export type CustomerActivityLevel = "customer" | "category" | "product"

export function CustomerPurchaseActivity({ row, level, setLevel, missingItems }: {
  row: CustomerOverview; level: CustomerActivityLevel; setLevel: (value: CustomerActivityLevel) => void; missingItems: boolean
}) {
  const { date, state, today } = useDemo()
  const { activity, customer, purchase, invoices } = row
  const days = [...new Set(invoices.map(invoice => invoice.source.billDate).filter(day => day <= today))].sort()
  const recent = days.slice(-9)
  const window = timingAvailable(activity.last, state.coverage.invoice, today) && activity.expected && activity.graceEnd
    ? date(activity.expected) + " – " + date(activity.graceEnd) : "—"
  const scope = level === "category" ? "Category" : "Product"
  const itemCutoff = state.coverage.items < state.coverage.invoice ? state.coverage.items : state.coverage.invoice
  const rows: ProductActivityRow[] = purchase.filter(item => item.scope === scope).map(item => ({
    ...item, customer, reliable: timingAvailable(item.last, itemCutoff, today, missingItems),
  }))

  return <Panel title="Purchase activity"
    description="Each level uses its own complete reporting coverage and recorded purchase history across reporting periods."
    action={level !== "customer" && <Button variant="outline" disabled={!rows.length} onClick={() => exportProductActivity(rows)}><Download /> Export activity CSV</Button>}>
    <div className="table-tools customer-tools">
      <Field label="Activity level"><Select value={level} onChange={event => setLevel(event.target.value as CustomerActivityLevel)}>
        <option value="customer">Customer-level Activity</option><option value="category">Category-level Activity</option><option value="product">Product-level Activity</option>
      </Select></Field>
    </div>
    {level === "customer" ? <>
      <DataTable caption="Purchase activity" data={[{ activity }]} columns={[
        { header: "Scope", cell: () => "Overall purchases" },
        { header: "Last Purchase Date", cell: () => date(activity.last) },
        { header: "Typical Cycle", cell: () => activity.cycle === null ? "—" : cycleLabel(activity.cycle) },
        { header: "Purchase Occasions", cell: () => days.length },
        { header: "Days Since Purchase", cell: () => activity.since ?? "—" },
        { header: "Expected Window", cell: () => window },
        { header: "Activity Status", cell: () => <Status>{customerActivityLabel(activity)}</Status> },
      ]} />
      {timingAvailable(activity.last, state.coverage.invoice, today) && activity.expected && activity.graceEnd && <dl className="invoice-fields customer-panel-note">
        <div><dt>Last Purchase Date</dt><dd>{date(activity.last)}</dd></div>
        <div><dt>Purchase Cycle</dt><dd>{cycleLabel(activity.cycle)}</dd></div>
        <div><dt>Expected Purchase Date</dt><dd>{date(activity.expected)}</dd></div>
        <div><dt>Grace Period</dt><dd>{formatDays(activity.graceDays)}</dd></div>
        <div><dt>Grace Period End Date</dt><dd>{date(activity.graceEnd)}</dd></div>
        <div><dt>Overdue Days after Grace Period</dt><dd>{formatDays(activity.overdue)}</dd></div>
      </dl>}
      <div className="customer-panel-note">
        <p>{customerActivityExplanation(activity)} Assessment through {date(state.coverage.invoice < today ? state.coverage.invoice : today)}.</p>
        {recent.length > 1 && <details className="editor-reasons"><summary>Recent purchase intervals</summary>
          <p>{recent.slice(1).map((day, index) => formatDays(daysBetween(recent[index], day))).join(", ")}</p>
        </details>}
      </div>
    </> : <ProductActivityTable key={scope} rows={rows} scope={scope} showCustomer={false} />}
  </Panel>
}
