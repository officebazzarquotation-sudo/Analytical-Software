import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { neon } from "@neondatabase/serverless"

function loadLocalEnv() {
  const file = resolve(process.cwd(), ".env.local")
  if (!existsSync(file)) return {}
  const env = {}
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const idx = trimmed.indexOf("=")
    if (idx <= 0) continue
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "")
  }
  return env
}

const fileEnv = loadLocalEnv()
const databaseUrl = process.env.DATABASE_URL_UNPOOLED || fileEnv.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || fileEnv.DATABASE_URL
if (!databaseUrl) {
  console.error("Missing DATABASE_URL_UNPOOLED / DATABASE_URL.")
  process.exit(1)
}

const localAppData = process.env.LOCALAPPDATA || ""
const workspacePath = process.env.OB_WORKSPACE_FILE || join(localAppData, "OB Analytical Software", "workspace.json")
if (!existsSync(workspacePath)) {
  console.error("Local workspace.json was not found.")
  process.exit(1)
}

const workspace = JSON.parse(readFileSync(workspacePath, "utf8"))
const sql = neon(databaseUrl)

async function batchInsert(label, rows, chunkSize, insertFn) {
  let processed = 0
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    await insertFn(chunk)
    processed += chunk.length
  }
  console.log(`Synced ${label}: ${processed} source rows`)
}

async function main() {
  await batchInsert("product_categories", workspace.categories ?? [], 200, async chunk => {
    const values = chunk.map(c => [c.id, c.name])
    const placeholders = values.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(",")
    await sql.query(`INSERT INTO product_categories (id, name) VALUES ${placeholders} ON CONFLICT (id) DO NOTHING`, values.flat())
  })

  await batchInsert("products", workspace.products ?? [], 200, async chunk => {
    const values = chunk.map(p => [p.id, p.name, p.normalizedName, p.categoryId, p.nature, p.unit ?? null, p.active !== false])
    const placeholders = values.map((_, i) => `(${Array.from({ length: 7 }, (_, j) => `$${i * 7 + j + 1}`).join(",")})`).join(",")
    await sql.query(
      `INSERT INTO products (id, name, normalized_name, category_id, nature, unit, active) VALUES ${placeholders} ON CONFLICT (id) DO NOTHING`,
      values.flat(),
    )
  })

  await batchInsert("customers", workspace.customers ?? [], 200, async chunk => {
    const values = chunk.map(c => [c.id, c.name, c.name.trim().replace(/\s+/g, " ").toLowerCase(), c.city ?? "", JSON.stringify(c.mobileNumbers ?? [])])
    const placeholders = values.map((_, i) => `($${i * 5 + 1}, $${i * 5 + 2}, $${i * 5 + 3}, $${i * 5 + 4}, $${i * 5 + 5}::jsonb)`).join(",")
    await sql.query(
      `INSERT INTO customers (id, name, normalized_name, city, mobile_numbers) VALUES ${placeholders} ON CONFLICT (id) DO NOTHING`,
      values.flat(),
    )
  })

  await batchInsert("import_runs", workspace.imports ?? [], 50, async chunk => {
    for (const r of chunk) {
      await sql.query(
        `INSERT INTO import_runs (
          id, report_type, source_label, imported_at, added_count, duplicate_count, rejected_count,
          total_count, unmatched_count, review_count, replacements_count, coverage_through,
          reported_from, reported_to, latest_transaction, duplicate_refs, workbook_summary
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb)
        ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.reportType, r.fileName, r.importedAt, r.added ?? 0, r.duplicates ?? 0, r.rejected ?? 0,
          r.total ?? null, r.unmatched ?? null, r.review ?? null, r.replacements ?? null,
          r.coverageThrough || null, r.reportedFrom || null, r.reportedTo || null, r.latestTransaction || null,
          r.duplicateRefs ? JSON.stringify(r.duplicateRefs) : null,
          r.workbook ? JSON.stringify(r.workbook) : null,
        ],
      )
    }
  })

  await batchInsert("invoices", workspace.invoices ?? [], 200, async chunk => {
    const cols = 15
    const values = chunk.map(inv => {
      const s = inv.source
      return [
        s.billNo, inv.customerId, inv.importBatch || null, s.poNo ?? "", s.billDate,
        s.poDate || null, s.rawPoDate ?? null, s.cd ?? "", s.partyName, s.cityName ?? "",
        s.partyGstinNo ?? "", s.gstAssessableAmount, s.stateTaxAmount ?? null,
        s.centralTaxAmount ?? null, s.integratedTaxAmount ?? null,
      ]
    })
    const valuesWithTail = chunk.map((inv, idx) => [...values[idx], inv.source.cessAmount ?? 0, inv.source.billAmount])
    const totalCols = cols + 2
    const placeholders = valuesWithTail.map((_, i) => `(${Array.from({ length: totalCols }, (_, j) => `$${i * totalCols + j + 1}`).join(",")})`).join(",")
    await sql.query(
      `INSERT INTO invoices (
        bill_no, customer_id, import_batch_id, po_no, bill_date, po_date, raw_po_date, cd,
        party_name, city_name, party_gstin_no, gst_assessable_paise, state_tax_paise,
        central_tax_paise, integrated_tax_paise, cess_paise, bill_amount_paise
      ) VALUES ${placeholders} ON CONFLICT (bill_no) DO NOTHING`,
      valuesWithTail.flat(),
    )
  })

  await batchInsert("invoice_items", workspace.invoiceItems ?? [], 250, async chunk => {
    const cols = 13
    const values = chunk.map(it => [
      it.id, it.invoiceBillNo, it.productId, it.source.batch || null,
      it.quantity, it.ratePaise, it.amountPaise,
      it.source.billNoA, it.source.billNoC, it.source.ri ?? "",
      it.source.row, it.source.sheet ?? null, it.source.billDate || null,
    ])
    const placeholders = values.map((_, i) => `(${Array.from({ length: cols }, (_, j) => `$${i * cols + j + 1}`).join(",")})`).join(",")
    await sql.query(
      `INSERT INTO invoice_items (
        id, invoice_bill_no, product_id, import_batch_id, quantity, rate_paise, amount_paise,
        source_bill_no_a, source_bill_no_c, source_ri, source_row, source_sheet, source_bill_date
      ) VALUES ${placeholders} ON CONFLICT (id) DO NOTHING`,
      values.flat(),
    )
  })

  await batchInsert("follow_up_events", workspace.followUps ?? [], 100, async chunk => {
    for (const f of chunk) {
      await sql.query(
        `INSERT INTO follow_up_events (
          id, customer_id, task_id, follow_up_by, communication_method, contact_date,
          purchase_date, response, remarks, next_date, status, reason_ids, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)
        ON CONFLICT (id) DO NOTHING`,
        [
          f.id, f.customerId, f.taskId ?? f.id, f.followUpBy ?? null, f.communicationMethod ?? null,
          f.contactDate, f.purchaseDate || null, f.response, f.remarks ?? "", f.nextDate || null,
          f.status, JSON.stringify(f.reasonIds ?? []), f.createdAt || new Date().toISOString(),
        ],
      )
      await sql.query(
        `INSERT INTO follow_up_tasks (id, customer_id, status, purchase_date, reason_ids, latest_event_id, next_date)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [
          f.taskId ?? f.id, f.customerId, f.status, f.purchaseDate || null,
          JSON.stringify(f.reasonIds ?? []), f.id, f.nextDate || null,
        ],
      )
    }
  })

  for (const type of ["invoice", "items"]) {
    const start = workspace.coverageStart?.[type] || null
    const through = workspace.coverage?.[type] || null
    await sql.query(
      `INSERT INTO report_coverage (report_type, coverage_start, covered_through)
       VALUES ($1, $2, $3)
       ON CONFLICT (report_type) DO NOTHING`,
      [type, start, through],
    )
  }

  if (workspace.settings) {
    const s = workspace.settings
    await sql.query(
      `INSERT INTO workspace_settings (id, company_name, financial_year, amount_type, date_format, theme)
       VALUES (1, $1, $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [s.companyName, s.financialYear, s.amountType, s.dateFormat, s.theme],
    )
  }

  for (const id of workspace.readNotifications ?? []) {
    await sql.query(`INSERT INTO read_notifications (notification_id) VALUES ($1) ON CONFLICT DO NOTHING`, [id])
  }

  // Reconcile counts and exact integer-paise financial totals.
  let localGross = 0n, localGst = 0n, localNet = 0n, localItem = 0n
  for (const inv of workspace.invoices ?? []) {
    const s = inv.source
    const gst = BigInt(s.stateTaxAmount ?? 0) + BigInt(s.centralTaxAmount ?? 0) + BigInt(s.integratedTaxAmount ?? 0)
    localGst += gst
    localGross += gst === 0n ? BigInt(s.billAmount) : BigInt(s.gstAssessableAmount)
    localNet += BigInt(s.billAmount)
  }
  for (const it of workspace.invoiceItems ?? []) localItem += BigInt(it.amountPaise)

  const [inv] = await sql.query(`SELECT count(*)::int AS c, COALESCE(sum(gross_amount_paise),0)::text AS gross, COALESCE(sum(gst_amount_paise),0)::text AS gst, COALESCE(sum(net_amount_paise),0)::text AS net FROM invoices`)
  const [it] = await sql.query(`SELECT count(*)::int AS c, COALESCE(sum(amount_paise),0)::text AS amt FROM invoice_items`)
  const counts = {}
  for (const t of ["customers", "product_categories", "products", "follow_up_events", "import_runs", "deleted_import_runs", "read_notifications"]) {
    const [row] = await sql.query(`SELECT count(*)::int AS c FROM ${t}`)
    counts[t] = row.c
  }
  console.log("Reconciliation:", JSON.stringify({
    counts: { ...counts, invoices: inv.c, invoice_items: it.c },
    grossMatch: inv.gross === localGross.toString(),
    gstMatch: inv.gst === localGst.toString(),
    netMatch: inv.net === localNet.toString(),
    itemAmountMatch: it.amt === localItem.toString(),
  }, null, 2))
}

main().catch(error => {
  console.error("Migration error:", error instanceof Error ? error.message : String(error))
  process.exit(1)
})
