import { addDays, daysBetween, formatDays } from "../dates"
import type { PurchasingNature } from "./types"

export const purchaseRules = { recentIntervals: 8, graceFraction: 0.25, freshnessDays: 30, declineFraction: 0.25 }

export function isRecurring(nature: PurchasingNature) {
  return nature === "Recurring Consumable" || nature === "Usage-Based Consumable" || nature === "Recurring Service"
}

function percentile(values: number[], fraction: number) {
  const position = (values.length - 1) * fraction
  const lower = Math.floor(position)
  return values[lower] + (values[Math.ceil(position)] - values[lower]) * (position - lower)
}

export function purchaseActivity(history: string[], coverage: string, today: string, nature: PurchasingNature) {
  const dates = [...new Set(history.filter(date => date <= today))].sort()
  const last = dates.at(-1) ?? null
  const asOf = coverage < today ? coverage : today
  const since = last && coverage ? Math.max(0, daysBetween(last, asOf)) : null
  const intervals = dates.slice(1).map((date, index) => daysBetween(dates[index], date))
    .slice(-purchaseRules.recentIntervals).sort((a, b) => a - b)
  const median = intervals.length ? percentile(intervals, 0.5) : null
  const variation = median === null ? null : percentile(intervals, 0.75) - percentile(intervals, 0.25)
  const base = { last, since, occasions: dates.length, variation, cycle: null as number | null,
    start: null as string | null, end: null as string | null, overdue: false }

  if (!coverage) return { ...base, review: false, pattern: "Insufficient history", status: "Insufficient history",
    recommendation: "Complete item report coverage is not confirmed." }

  if (!isRecurring(nature)) {
    const review = dates.length >= 3 && since !== null && median !== null && since > Math.max(120, 2 * median)
    return { ...base, review, pattern: nature === "Durable" ? "Durable" : "Requirement-based",
      status: review ? "Review suggested" : "Occasional",
      recommendation: review ? "Check whether the customer still needs this range." :
        nature === "Durable" ? "Consider servicing or related supplies during a relationship review." : "Discuss requirements when relevant." }
  }
  if (dates.length < 3 || !last || median === null) {
    return { ...base, review: false, pattern: "Insufficient history", status: "Insufficient history",
      recommendation: "At least three distinct purchase dates are needed to estimate a cycle." }
  }

  const cycle = Math.round(median)
  const grace = Math.ceil(Math.max(median * purchaseRules.graceFraction, percentile(intervals, 0.75) - median))
  if (grace >= median && variation !== null && variation > median) {
    return { ...base, review: false, pattern: "Irregular", status: "Insufficient history",
      recommendation: "Purchase timing varies too much for a reliable window. Check requirements directly." }
  }
  const start = addDays(last, Math.max(1, cycle - grace))
  const end = addDays(last, cycle + grace)
  const overdue = asOf > end
  const expected = asOf >= start && !overdue
  return {
    ...base, review: false, cycle, start, end, overdue,
    pattern: variation !== null && variation > median * purchaseRules.graceFraction ? "Flexible recurring" : "Regular recurring",
    status: overdue ? "Follow-up required" : expected ? "Purchase expected" : "On track",
    recommendation: overdue ? "Check whether this regular requirement is due." : expected
      ? "Customer is within the usual purchasing window." : "Normally purchased every " + formatDays(cycle) + ".",
  }
}

export type PurchaseActivity = ReturnType<typeof purchaseActivity>
