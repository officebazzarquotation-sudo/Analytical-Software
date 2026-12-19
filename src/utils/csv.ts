type CsvValue = string | number

export function csvText(rows: CsvValue[][]) {
  return rows.map(row => row.map(value => {
    const safe = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@\-])/u.test(value) ? "'" + value : String(value)
    return '"' + safe.replaceAll('"', '""') + '"'
  }).join(",")).join("\r\n")
}

export function downloadCsv(filename: string, rows: CsvValue[][]) {
  const blob = new Blob(["\uFEFF", csvText(rows)], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}
