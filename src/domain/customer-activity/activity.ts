import { daysBetween, formatDays } from "../dates"
import { evaluatePurchaseDue, PURCHASE_GRACE_PERIOD_DAYS } from "../products/activity"
import { GROUPS } from "../types"
import type { CustomerGroup, Invoice } from "../types"

export function customerGroup(name: string): CustomerGroup {
  const letter = name.match(/[A-Za-z]/)?.[0].toUpperCase() ?? ""
  if (letter >= "A" && letter <= "D") return GROUPS[0]
  if (letter >= "E" && letter <= "J") return GROUPS[1]
  if (letter >= "K" && letter <= "R") return GROUPS[2]
  if (letter >= "S" && letter <= "Z") return GROUPS[3]
  return GROUPS[4]
}

export function calculateActivity(invoices: Invoice[], today: string, coverage = today) {
  const dates = [...new Set(invoices.map(invoice => invoice.source.billDate))]
    .filter(date => date <= today)
    .sort()
  const last = dates.at(-1) ?? null
  const asOf = coverage < today ? coverage : today
  const since = last && coverage ? Math.max(0, daysBetween(last, asOf)) : null

  if (!coverage || dates.length < 3 || !last) {
    return {
      last, since, cycle: null, expected: null, graceDays: PURCHASE_GRACE_PERIOD_DAYS,
      graceEnd: null, overdue: 0, approaching: false, inGracePeriod: false,
      status: "Insufficient data" as const,
    }
  }

  const intervals = dates.slice(1).map((date, index) => daysBetween(dates[index], date)).sort((a, b) => a - b)
  const middle = Math.floor(intervals.length / 2)
  const cycle = intervals.length % 2
    ? intervals[middle]
    : Math.round((intervals[middle - 1] + intervals[middle]) / 2)
  const due = evaluatePurchaseDue(last, cycle, asOf)
  const overdue = due.overdueDays
  const approachingWindow = Math.min(7, Math.ceil(cycle / 4))
  const status = overdue > cycle ? "Lapsed" : overdue > 0 ? "Inactive" : "Active"

  return {
    last, since, cycle, expected: due.expected, graceDays: due.graceDays, graceEnd: due.graceEnd,
    overdue, inGracePeriod: due.inGracePeriod, status,
    approaching: asOf <= due.expected && daysBetween(asOf, due.expected) <= approachingWindow,
  } as const
}

export type Activity = ReturnType<typeof calculateActivity>

export function cycleLabel(cycle: number | null) {
  return cycle === null ? "Insufficient data" : formatDays(cycle)
}
