import type { DateFormat } from "./types"

export const DEMO_COVERAGE_START = "2025-12-09"
export const DEMO_TODAY = "2026-12-07"
export const TIME_ZONE = "Asia/Kolkata"
const businessDate = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: TIME_ZONE,
})
const dayMs = 86_400_000
const fullMonth = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" })
const shortMonth = new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" })

export function kolkataDate(value: Date) {
  return businessDate.format(value)
}

export function businessToday() {
  return kolkataDate(new Date())
}

export function toDay(value: string) {
  return new Date(value + "T00:00:00Z")
}

export function dayString(day: Date) {
  return day.toISOString().slice(0, 10)
}

export function addDays(value: string, count: number) {
  return dayString(new Date(toDay(value).valueOf() + count * dayMs))
}

export function subtractMonths(value: string, count: number) {
  const date = toDay(value)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() - count)
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, last))
  return dayString(date)
}

export function daysBetween(from: string, to: string) {
  return Math.round((toDay(to).valueOf() - toDay(from).valueOf()) / dayMs)
}

export function formatDays(days: number) {
  return days + (days === 1 ? " day" : " days")
}

export function financialYear(value: string) {
  const date = toDay(value)
  return date.getUTCFullYear() - Number(date.getUTCMonth() < 3)
}

export function fyLabel(year: number) {
  return "FY " + year + "–" + String(year + 1).slice(-2)
}

export function formatDate(value: string | null, format: DateFormat = "DD/MM/YYYY") {
  if (!value) return "—"
  const [year, month, day] = value.split("-")
  if (format === "YYYY-MM-DD") return value
  if (format === "DD MMM YYYY") return day + " " + shortMonth.format(toDay(value)) + " " + year
  return day + "/" + month + "/" + year
}

export function monthInfo(key: string) {
  const date = toDay(key + "-01")
  return {
    key,
    short: shortMonth.format(date),
    label: fullMonth.format(date) + " " + date.getUTCFullYear(),
  }
}

export function monthKeys(from: string, to: string) {
  const keys: string[] = []
  const cursor = toDay(from.slice(0, 7) + "-01")
  while (dayString(cursor).slice(0, 7) <= to.slice(0, 7)) {
    keys.push(dayString(cursor).slice(0, 7))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return keys
}

export interface Period {
  year: number
  month: string
  from: string
  to: string
}

export function defaultPeriod(year: number): Period {
  return { year, month: "", from: "", to: "" }
}

export function periodBounds(period: Period) {
  const start = period.year + "-04-01"
  const end = (period.year + 1) + "-03-31"
  const monthStart = period.month ? period.month + "-01" : start
  const monthDate = toDay(monthStart)
  const monthEnd = period.month
    ? dayString(new Date(Date.UTC(monthDate.getUTCFullYear(), monthDate.getUTCMonth() + 1, 0)))
    : end

  return {
    from: period.from > monthStart ? period.from : monthStart,
    to: period.to && period.to < monthEnd ? period.to : monthEnd,
  }
}
