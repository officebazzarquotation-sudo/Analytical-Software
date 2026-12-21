import { parentPort, workerData } from "node:worker_threads"
import { read, utils } from "xlsx"

try {
  const bytes = Buffer.from(workerData, "base64")
  const xlsx = bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]))
  const xls = bytes.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
  if (!xlsx && !xls) throw new Error("Choose a valid XLS or XLSX workbook.")
  const book = read(bytes, { type: "buffer", cellDates: false, cellText: true })
  if (!book.SheetNames.length || book.SheetNames.length > 100) throw new Error("Use a workbook with 1–100 worksheets.")
  const date1904 = Boolean(book.Workbook?.WBProps?.date1904)
  let cellCount = 0
  const sheets = book.SheetNames.map(name => {
    const sheet = book.Sheets[name]
    const rows = new Map()
    for (const address of Object.keys(sheet)) {
      if (address.startsWith("!")) continue
      const { r, c } = utils.decode_cell(address)
      if (c >= 128 || ++cellCount > 3_000_000) throw new Error("The workbook has too many populated cells. Split it into smaller reports.")
      const cell = sheet[address]
      const value = cell.t === "e" || cell.t === "b" || (cell.f && cell.v == null) ? "#INVALID_CELL" : cell.v
      if (value == null || value === "") continue
      const cells = rows.get(r + 1) ?? []
      // Retain formatted leading zeroes on identifiers. Binary numeric values still drive amounts and dates.
      cells[c] = typeof value === "number" && /^0\d+$/.test(cell.w ?? "") ? cell.w : value
      rows.set(r + 1, cells)
    }
    return { name, date1904, rows: [...rows].sort(([a], [b]) => a - b).map(([row, cells]) => ({ row, cells: Array.from(cells, value => value ?? null) })) }
  })
  parentPort.postMessage({ sheets })
} catch (error) {
  parentPort.postMessage({ error: error instanceof Error && /^(Choose|Use|The workbook)/.test(error.message)
    ? error.message : "Excel could not read this report. Check that the workbook opens and is not password protected." })
}
