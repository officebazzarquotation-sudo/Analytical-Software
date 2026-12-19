export const importStatuses = ["Ready", "Duplicate", "Unmatched", "Requires review", "Rejected"] as const
export type ImportStatus = typeof importStatuses[number]

export interface Validation {
  status: ImportStatus
  message: string
}

export function importCounts(rows: Validation[]) {
  const counts = { total: rows.length, added: 0, duplicates: 0, unmatched: 0, review: 0, rejected: 0 }
  for (const row of rows) {
    switch (row.status) {
      case "Ready": counts.added++; break
      case "Duplicate": counts.duplicates++; break
      case "Unmatched": counts.unmatched++; break
      case "Requires review": counts.review++; break
      case "Rejected": counts.rejected++; break
    }
  }
  return counts
}
