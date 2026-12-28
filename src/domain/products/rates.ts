export const MAX_RATE_PAISE = 999_999_999_99 // ₹99,99,99,999.99

/**
 * Parses a user-entered rupee string (e.g. "145", "145.5", "1,250.75") into integer paise.
 * Blank input returns null ("not set"). Throws an Error on negative, malformed, or overflowing values.
 */
export function parseRupeesToPaise(raw: string, label = "Rate"): number | null {
  const cleaned = raw.trim().replaceAll(",", "").replace(/^₹\s*/, "")
  if (!cleaned) return null
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`${label} must be a non-negative amount with at most 2 decimal places.`)
  }
  const [rupeePart, paisePart = ""] = cleaned.split(".")
  const paise = Number(rupeePart) * 100 + Number(paisePart.padEnd(2, "0"))
  if (!Number.isSafeInteger(paise) || paise < 0 || paise > MAX_RATE_PAISE) {
    throw new Error(`${label} is out of the supported range.`)
  }
  return paise
}

export function formatPaiseInput(paise?: number | null): string {
  if (paise == null) return ""
  const rupees = (paise / 100).toFixed(2)
  return rupees.endsWith(".00") ? rupees.slice(0, -3) : rupees.replace(/0$/, "")
}

export function rateVariance(currentPaise: number | null, referencePaise: number | null | undefined) {
  if (currentPaise == null || referencePaise == null) {
    return { differencePaise: null, percentage: null }
  }
  const differencePaise = currentPaise - referencePaise
  const percentage = referencePaise > 0 ? (differencePaise / referencePaise) * 100 : null
  return { differencePaise, percentage }
}
