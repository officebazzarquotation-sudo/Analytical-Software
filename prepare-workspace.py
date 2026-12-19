"""Prepare one local workspace from the two supplied Excel exports, without changing either source."""
from argparse import ArgumentParser
from collections import Counter
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
import json
from pathlib import Path
import re
from openpyxl import load_workbook

INVOICE_FIELDS = (
    "PO No.", "Bill Date", "PO Date", "Bill No", "C/D", "Party Name", "City Name", "Party GSTIN No",
    "GST Assessable Amount", "State/UT Tax Amount", "Central Tax Amount", "Integrated Tax Amount", "Cess Amount", "Bill Amount",
)

def text(value):
    return "" if value is None else str(value).strip()

def party_key(value):
    return " ".join(text(value).split()).casefold()

def account_name(value):
    return " ".join(text(value).split())

def iso_day(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raise ValueError("Expected an Excel date.")

def paise(value):
    if value is None:
        return None
    if type(value) not in (int, float):
        raise ValueError("Expected a numeric invoice amount.")
    amount = Decimal(str(value))
    if not amount.is_finite() or amount < 0:
        raise ValueError("A negative or invalid invoice amount needs review.")
    return int((amount * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

def contacts(path):
    workbook = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        rows = workbook.active.iter_rows(values_only=True)
        headers = [text(value).casefold() for value in next(rows)]
        name_index, mobile_index = headers.index("party name"), headers.index("mobile")
        accounts = {}
        counts = Counter()
        for row in rows:
            name, value = account_name(row[name_index]), text(row[mobile_index])
            if not name and not value:
                continue
            counts["source"] += 1
            if not name:
                counts["rejected"] += 1
                continue
            key = party_key(name)
            numbers = {}
            # This export separates multiple entries by wide padding as well as punctuation.
            for part in re.split(r"[,;/\r\n]+|[ \t]{2,}", value):
                part = part.strip()
                if not part:
                    continue
                digits = re.sub(r"\D", "", part)
                if re.fullmatch(r"\+?[\d ().-]+", part) and 7 <= len(digits) <= 15 and len(set(digits)) > 1:
                    numbers.setdefault(("+" if part.startswith("+") else "") + digits, part)
                else:
                    counts["invalid_phone_entries"] += 1
            if key in accounts:
                if accounts[key]["mobileNumbers"] != list(numbers.values()):
                    raise ValueError("Conflicting phone lists for the same normalized party name.")
                counts["duplicates"] += 1
                continue
            accounts[key] = {"id": f"customer-{len(accounts) + 1}", "name": name, "city": "", "mobileNumbers": list(numbers.values())}
        return accounts, counts
    finally:
        workbook.close()

def invoices(path, accounts):
    workbook = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        rows = enumerate(workbook.active.iter_rows(max_col=len(INVOICE_FIELDS), values_only=True), 1)
        period = None
        for row_number, row in rows:
            if tuple(text(value) for value in row) == INVOICE_FIELDS:
                break
            tokens = re.findall(r"\b\d{2}/\d{2}/\d{4}\b", text(row[0]))
            if len(tokens) == 2:
                period = tuple(datetime.strptime(token, "%d/%m/%Y").date().isoformat() for token in tokens)
        else:
            raise ValueError("The expected invoice columns were not found.")
        if not period or period[0] > period[1]:
            raise ValueError("The invoice export needs an explicit reporting interval.")
        invoices_by_bill = {}
        totals_row = None
        counts = Counter()
        columns = (8, 9, 10, 11, 12, 13)
        totals = [0] * len(columns)
        for row_number, row in rows:
            if not any(value is not None for value in row):
                continue
            if text(row[7]).casefold() in {"total", "grand total"} and not any(row[:7]):
                if totals_row is not None:
                    raise ValueError("Multiple invoice totals rows need review.")
                totals_row = row
                continue
            if totals_row is not None:
                raise ValueError("Unexpected records after the invoice totals row.")
            counts["source"] += 1
            try:
                po, bill, party = text(row[0]), text(row[3]), account_name(row[5])
                bill_date = iso_day(row[1])
                if not bill or not party or not period[0] <= bill_date <= period[1]:
                    raise ValueError("Missing bill or party, or date outside the export interval.")
                if text(row[4]).casefold() != "debit":
                    raise ValueError("Payment and credit records require separate mapping.")
                assessable, state, central, integrated, cess, amount = (paise(row[i]) for i in columns)
                if amount is None or (assessable is None and any((state, central, integrated))):
                    raise ValueError("Missing bill or assessable value.")
                key = party_key(party)
                city = text(row[6])
                if key not in accounts:
                    accounts[key] = {"id": f"customer-{len(accounts) + 1}", "name": party, "city": city, "mobileNumbers": []}
                    counts["invoice_only"] += 1
                customer = accounts[key]
                if not customer["city"] and city:
                    customer["city"] = city
                po_date = row[2]
                invalid_po_date = po_date is not None and not isinstance(po_date, (date, datetime))
                if invalid_po_date:
                    counts["invalid_po_dates"] += 1
                invoice = {
                    "customerId": customer["id"],
                    "source": {"poNo": po, "billDate": bill_date, "poDate": "" if po_date is None or invalid_po_date else iso_day(po_date),
                        **({"rawPoDate": text(po_date)} if invalid_po_date else {}),
                        "billNo": bill, "cd": text(row[4]), "partyName": party, "cityName": city, "partyGstinNo": text(row[7]),
                        "gstAssessableAmount": assessable or 0, "stateTaxAmount": state, "centralTaxAmount": central,
                        "integratedTaxAmount": integrated, "cessAmount": cess or 0, "billAmount": amount},
                }
                if bill in invoices_by_bill:
                    if invoices_by_bill[bill] != invoice:
                        raise ValueError("Conflicting records share a bill number.")
                    counts["duplicates"] += 1
                    continue
                invoices_by_bill[bill] = invoice
                for i, value in enumerate((assessable, state, central, integrated, cess, amount)):
                    totals[i] += value or 0
            except ValueError as error:
                raise ValueError(f"Invoice worksheet row {row_number}: {error}") from error
        if totals_row is None or totals != [paise(totals_row[i]) or 0 for i in columns]:
            raise ValueError("Accepted invoice totals do not reconcile to the export totals row.")
        return list(invoices_by_bill.values()), period, counts
    finally:
        workbook.close()

def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--customers", type=Path, required=True)
    parser.add_argument("--invoices", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="A new private path outside the source repository")
    args = parser.parse_args()
    accounts, contact_counts = contacts(args.customers)
    contact_total = len(accounts)
    invoice_rows, period, invoice_counts = invoices(args.invoices, accounts)
    now = datetime.now(timezone.utc).isoformat()
    last = max(row["source"]["billDate"] for row in invoice_rows)
    fiscal_year = int(period[0][:4]) - (period[0][5:7] < "04")
    snapshot = {
        "version": 2, "mode": "live", "customers": list(accounts.values()), "invoices": invoice_rows,
        "followUps": [], "readNotifications": [], "products": [], "categories": [], "invoiceItems": [],
        "coverageStart": {"invoice": period[0]}, "coverage": {"invoice": period[1], "items": ""},
        "settings": {"financialYear": fiscal_year, "amountType": "gross", "dateFormat": "DD/MM/YYYY", "theme": "light",
                     "companyName": "OB Analytical Software"},
        "imports": [
            {"id": "initial-invoices", "fileName": "Invoice Report", "reportType": "invoice", "importedAt": now,
             "total": invoice_counts["source"], "added": len(invoice_rows), "duplicates": invoice_counts["duplicates"],
             "rejected": 0, "coverageThrough": period[1], "latestTransaction": last},
            {"id": "initial-customers", "fileName": "Customer Mobile Numbers", "reportType": "mobiles", "importedAt": now,
             "total": contact_counts["source"], "added": contact_total, "duplicates": contact_counts["duplicates"],
             "rejected": contact_counts["rejected"], "replacements": 0},
        ],
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as target:
        json.dump(snapshot, target, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    print(json.dumps({"customers": len(accounts), "contact_accounts": contact_total, "contact_source_rows": contact_counts["source"],
                      "invoice_only_accounts": invoice_counts["invoice_only"], "invoice_rows": len(invoice_rows),
                      "contact_duplicates": contact_counts["duplicates"], "phone_entries_needing_review": contact_counts["invalid_phone_entries"],
                      "customers_with_numbers": sum(bool(row["mobileNumbers"]) for row in accounts.values()),
                      "coverage": period, "invalid_optional_po_dates": invoice_counts["invalid_po_dates"], "invoice_totals_reconcile": True}))

if __name__ == "__main__":
    main()
