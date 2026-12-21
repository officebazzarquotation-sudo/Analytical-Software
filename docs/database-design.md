# Follow-up interaction data and historical collection design

## Phase 01.12 interaction records

The local repository appends `followUpBy`, `communicationMethod`, `taskId` and `createdAt` to new interactions. Names are trimmed text and the method is Phone Call, WhatsApp or Email. The first saved interaction identifies a new task. Later interactions reuse that task ID. Continuing an applicable legacy task uses its existing interaction ID as the link. Older records can omit the new fields and retain their original contents.

For the future NeonDB PostgreSQL schema, keep customer and task references, a person-name snapshot, a constrained communication method and a creation timestamp on each interaction. Keep historical attribution nullable for older imports and validate both fields for new writes. Future authentication can add a verified user reference alongside the recorded name.

## Historical PocketBase proposal

This design is for a future PocketBase deployment backed by its managed SQLite storage. The prototype uses the mock repository and LocalStorage.

| Collection | Proposed fields and types | Responsibility |
| --- | --- | --- |
| `users` | Auth collection. `name` text, `role` select, `active` bool | Sign-in and roles such as administrator, analyst and follow-up staff. |
| `customers` | `display_name`, `normalized_name`, `city` text. `group` select. Optional `source_party_key` text and `mobile_numbers` JSON array of strings | Stable party identity. Link invoices and conversations to this record. |
| `invoices` | `customer` and `import_run` relations. `bill_no`, `po_no`, `cd`, source `party_name`, `city_name`, `party_gstin` text. `bill_date` and `po_date` date-only text with ISO validation. Assessable, tax components, cess, bill amount and optional derived gross, GST and net fields as integer numbers in paise | Preserve Miracle source fields and import provenance. Apply the confirmed amount rules. Optional calculated fields are server-owned and rebuildable. |
| `invoice_items` | Required `invoice`, `product` and `import_run` relations. `source_bill_no_a`, `source_bill_no_c`, `source_ri`, `source_product_name`, `source_quantity` text. `source_row` integer, `rate_paise` and `amount_paise` integer | Store validated item lines with traceability. Preserve exact decimal quantity text alongside any validated numeric projection. |
| `products` | `name`, `normalized_name`, optional `source_product_key` text. `category` relation, `purchasing_nature` select, optional `unit` text, `active` bool | Stable product identity and independently editable category and purchasing nature. |
| `product_categories` | `name`, stable `slug` text, `active` bool | Catalogue grouping for report and activity views. |
| `customer_activity` | Unique `customer` relation. `last_purchase_on`, `expected_purchase_on`, `as_of` ISO dates. `cycle_days`, `days_since`, `overdue_days` integer numbers. `status` select | Optional lookup or reporting projection, refreshed after invoice changes and when the business day changes. Invoices are the purchase source. |
| `customer_category_activity` | `customer`, `category` relations. `last_purchase_on`, `window_start`, `window_end`, `covered_through` ISO dates. `cycle_days`, `variation_days`, `occasion_count` numbers. `status` select | Rebuildable category analysis from verified item lines. |
| `customer_product_activity` | `customer`, `product` relations. Date, cadence, count and status fields as in category activity. Optional quantity statistics | Rebuildable product analysis with unit-specific evidence. |
| `follow_ups` | `customer`, optional `owner` relations. `last_contact_on`, `next_contact_on` ISO dates. `status` select. `active_reasons` JSON with type, scope, stable key and purchase episode evidence | One coordinated operational follow-up per customer. |
| `follow_up_history` | `follow_up`, `recorded_by` relations. `contact_on` and optional `next_contact_on` ISO dates. `response`, `status` select. `remarks` text, `reason_snapshot` JSON. Created timestamp | Append-only conversations, including which reasons were addressed. |
| `import_history` | `imported_by` relation. `report_type`, `status` selects. `source_label`, `idempotency_key` text. Optional verified `coverage_start`, `covered_through` ISO dates. Received, added, duplicate and rejected counts as integers. Optional `summary` JSON. Created timestamp | Audit invoice, item and contact runs. Record evidence of complete transaction coverage separately from import timestamps and latest transaction dates. |
| `notifications` | `recipient` relation and optional `follow_up` or `import_run` relation. `type` select, `dedupe_key`, `message` text, `read_at` optional date, created timestamp | Per-user in-app alerts and read state. |
| `settings` | `user` relation for a personal record. `financial_year_start` integer, `amount_type`, `date_format`, `theme` select, `company_display_name` text | Display preferences and workspace defaults. Shared workspace settings would require a distinct record scope. |

## Relationships and integrity

- A customer has many invoices and follow-up episodes, each episode has many history entries, and an import run can create many invoices. The optional activity projection has one record per customer.
- Index invoice dates and the customer/date pair. Confirm Miracle's invoice identifier scope before defining a unique key for live invoices. The prototype's bill-number-only check is for the fictional batch. Prefer a confirmed immutable source identifier for party matching.
- Use unique category slugs, unique trusted product identities, and unique customer/category and customer/product projection pairs. Index item invoice and product relations, import report type and coverage date, and follow-up customer and next contact date. Use a stable import identity and source-row position for idempotency after checking re-exports. Repeated product lines may be valid.
- Require positive, finite quantities with confirmed units where available, safe integer paise, valid customer and product relations, and verified invoice linkage. Stage unresolved lines and reconcile by invoice, customer and period, with diagnostics for missing detail, mismatches and ambiguous source keys. Confirm the two Bill No columns, R/I and Product Amount semantics before selecting a production matching key or reconciliation policy.
- Preserve blank source taxes separately from zero where the ingestion representation allows it. Validate numerical fields as safe integers. Use ISO text for date-only business fields and timestamps for actual events.
- Validate and commit a batch with its audit record in one trusted operation. Persist a follow-up state change and its history entry together. Treat activity as a rebuildable projection, and uniquely identify each notification within its recipient scope.
- Plan list, view and mutation rules by role, restrict invoice writes to authorized imports, and restrict read-state updates to the associated user. Enforce accounting and privacy rules on the server. The planned PostgreSQL backend replaces local data access while retaining the report and profile entry points.
- Authorize product master editing separately from report reading and conversation entry. Compute verified coverage, monthly rollups, purchase windows and reason episodes in trusted server operations after imports or catalogue updates. The planned office Windows server deployment depends on administrator approval and capacity verification.

## Follow-up Management access

The current local repository appends history with a task reference, date, reported employee, communication method, response, remarks, recorded status and callback. Existing conversations stay readable with absent attribution. Stage, next action and daily counts are derived. Preserve the submission ID and update task evidence and history in one transaction in the future PostgreSQL backend.

Owner has overall access. Staff can access the follow-up tasks, approved reasons, mobile contacts, conversations and verified non-financial product purchase history. Staff may update mobile numbers, log contacts and schedule callbacks. Server authorization must exclude invoices, rates, GST, turnover, profit, imports and other financial endpoints from Staff access. This phase adds no authentication or data migration.
