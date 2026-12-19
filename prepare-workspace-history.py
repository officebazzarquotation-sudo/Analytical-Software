"""Stage prior-year Miracle invoice exports into an existing local workspace."""

from argparse import ArgumentParser
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
from pathlib import Path
import json
import re

from openpyxl import load_workbook

def text(value):
    return "" if value is None else str(value).strip()


def account_name(value):
    return " ".join(text(value).split())


def party_key(value):
    return account_name(value).casefold()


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
    if not amount.is_finite():
        raise ValueError("An invalid invoice amount needs review.")
    return int((amount * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

OLD_FIELDS = ("Bill Date", "Bill No", "C/D", "Party Name", "City Name", "Party GSTIN No",
              "GST Assessable Amount", "State/UT Tax Amount", "Central Tax Amount", "Integrated Tax Amount", "Bill Amount")
NEW_FIELDS = ("PO No.", "Bill Date", "PO Date", "Bill No", "C/D", "Party Name", "City Name", "Party GSTIN No",
              "GST Assessable Amount", "State/UT Tax Amount", "Central Tax Amount", "Integrated Tax Amount", "Cess Amount", "Bill Amount")


def sheet_rows(sheet):
    stream = enumerate(sheet.iter_rows(values_only=True), 1)
    interval = None
    for row_number, row in stream:
        tokens = re.findall(r"\b\d{2}/\d{2}/\d{4}\b", text(row[0]))
        if len(tokens) == 2:
            interval = tuple(datetime.strptime(token, "%d/%m/%Y").date().isoformat() for token in tokens)
        fields = tuple(text(value) for value in row)
        if fields in (OLD_FIELDS, NEW_FIELDS):
            break
    else:
        raise ValueError("Expected invoice columns were not found.")
    if not interval or interval[0] > interval[1]:
        raise ValueError("The worksheet has no valid reporting interval.")
    return fields, interval, stream


def import_sheet(sheet, state, accounts, bills, review, batch):
    fields, interval, stream = sheet_rows(sheet)
    if not interval[1] < state["coverageStart"]["invoice"]:
        raise ValueError("Invoice history overlaps the existing coverage.")
    expected_fy = int(interval[0][:4]) - (interval[0][5:7] < "04")
    if interval != (f"{expected_fy}-04-01", f"{expected_fy+1}-03-31"):
        raise ValueError("An invoice worksheet is not a complete financial year.")
    indices = {label: fields.index(label) for label in fields}
    totals_fields = ("GST Assessable Amount", "State/UT Tax Amount", "Central Tax Amount",
                     "Integrated Tax Amount", "Cess Amount", "Bill Amount")
    amounts = Counter()
    held_amounts = Counter()
    counts = Counter()
    total_row = None
    bill_counts = Counter(text(row[indices["Bill No"]]) for row in sheet.iter_rows(
        min_row=8, max_row=sheet.max_row-1, values_only=True))
    ambiguous_bills = {bill for bill, count in bill_counts.items() if count > 1}
    for row_number, row in stream:
        if not any(value is not None for value in row):
            continue
        if text(row[indices["Party GSTIN No"]]).casefold() == "total" and not any(row[:indices["Party GSTIN No"]]):
            if total_row is not None:
                raise ValueError("Multiple worksheet totals rows.")
            total_row = row
            continue
        if total_row is not None:
            raise ValueError("Unexpected rows follow the totals row.")
        counts["total"] += 1
        bill = text(row[indices["Bill No"]])
        party = account_name(row[indices["Party Name"]])
        day = iso_day(row[indices["Bill Date"]])
        if not bill or not interval[0] <= day <= interval[1]:
            raise ValueError(f"Invalid bill identity or date at worksheet row {row_number}.")
        values = {name: (paise(row[indices[name]]) if name in indices else 0) for name in totals_fields}
        if values["Bill Amount"] is None:
            if any(value is not None for name, value in values.items() if name in indices):
                raise ValueError(f"A partly blank invoice amount needs review at worksheet row {row_number}.")
            counts["review"] += 1
            review.append({"worksheet": sheet.title, "row": row_number, "reason": "All monetary fields are blank."})
            continue
        if any(value is not None and value < 0 for value in values.values()):
            counts["review"] += 1
            review.append({"worksheet": sheet.title, "row": row_number, "reason": "Negative accounting values need a confirmed transaction rule."})
            for name, value in values.items():
                held_amounts[name] += value or 0
            continue
        if values["GST Assessable Amount"] is None and any(values[name] for name in totals_fields[1:4]):
            raise ValueError(f"Missing GST assessable amount at worksheet row {row_number}.")
        if not party:
            counts["review"] += 1
            review.append({"worksheet": sheet.title, "row": row_number, "reason": "Party name is missing."})
            for name, value in values.items():
                held_amounts[name] += value or 0
            continue
        kind = text(row[indices["C/D"]]).casefold()
        if kind != "debit":
            if kind != "cash":
                raise ValueError(f"Unrecognized transaction kind at worksheet row {row_number}.")
            counts["review"] += 1
            review.append({"worksheet": sheet.title, "row": row_number, "reason": "Cash transaction accounting rule needs confirmation."})
            for name, value in values.items():
                held_amounts[name] += value or 0
            continue
        if bill in ambiguous_bills or bill in bills:
            counts["review"] += 1
            review.append({"worksheet": sheet.title, "row": row_number, "reason": "Bill number is reused within or across the imported years."})
            for name, value in values.items():
                held_amounts[name] += value or 0
            continue
        bills.add(bill)
        po_date = row[indices["PO Date"]] if "PO Date" in indices else None
        if po_date is not None and not isinstance(po_date, (date, datetime)):
            counts["invalid_optional_po_dates"] += 1
        key = party_key(party)
        customer = accounts.get(key)
        if customer is None:
            customer = {"id": f"customer-{len(state['customers'])+1}", "name": party,
                        "city": text(row[indices["City Name"]]), "mobileNumbers": []}
            accounts[key] = customer
            state["customers"].append(customer)
            counts["new_customers"] += 1
        source = {
            "poNo": text(row[indices["PO No."]]) if "PO No." in indices else "",
            "billDate": day, "poDate": iso_day(po_date) if isinstance(po_date, (date, datetime)) else "",
            "billNo": bill, "cd": text(row[indices["C/D"]]), "partyName": party,
            "cityName": text(row[indices["City Name"]]), "partyGstinNo": text(row[indices["Party GSTIN No"]]),
            "gstAssessableAmount": values["GST Assessable Amount"] or 0,
            "stateTaxAmount": values["State/UT Tax Amount"], "centralTaxAmount": values["Central Tax Amount"],
            "integratedTaxAmount": values["Integrated Tax Amount"], "cessAmount": values["Cess Amount"] or 0,
            "billAmount": values["Bill Amount"],
        }
        if po_date is not None and not isinstance(po_date, (date, datetime)):
            source["rawPoDate"] = text(po_date)
        state["invoices"].append({"customerId": customer["id"], "source": source})
        counts["added"] += 1
        for name, value in values.items():
            amounts[name] += value or 0
    if total_row is None:
        raise ValueError("A worksheet totals row is missing.")
    for name in totals_fields:
        if name in indices and amounts[name] + held_amounts[name] != (paise(total_row[indices[name]]) or 0):
            raise ValueError(f"Worksheet {sheet.title} {name} does not reconcile.")
    state["imports"].insert(0, {"id": f"{batch}:{expected_fy}", "fileName": "Invoice Report",
        "reportType": "invoice", "importedAt": datetime.now(timezone.utc).isoformat(),
        "total": counts["total"], "added": counts["added"], "duplicates": 0,
        "rejected": counts["review"], "reportedFrom": interval[0], "reportedTo": interval[1],
        "latestTransaction": max(
            entry["source"]["billDate"] for entry in state["invoices"] if interval[0] <= entry["source"]["billDate"] <= interval[1]),
    })
    return interval, counts


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", type=Path, required=True)
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--review", type=Path, required=True)
    args = parser.parse_args()
    if args.output.resolve() == args.workspace.resolve():
        raise ValueError("Stage to a separate path.")
    original = args.workspace.read_bytes()
    state = json.loads(original)
    if state.get("mode") != "live":
        raise ValueError("A live workspace is required.")
    batch = "invoice-history-" + sha256(args.workbook.read_bytes()).hexdigest()[:24]
    if any(entry["id"].startswith(batch) for entry in state["imports"]):
        raise ValueError("This workbook is already recorded in Import History.")
    previous = {key: state[key] for key in ("invoiceItems", "products", "categories", "followUps", "readNotifications", "settings")}
    accounts = {party_key(row["name"]): row for row in state["customers"]}
    if len(accounts) != len(state["customers"]):
        raise ValueError("Existing normalized customer names are not unique.")
    bills = {row["source"]["billNo"] for row in state["invoices"]}
    if len(bills) != len(state["invoices"]):
        raise ValueError("Existing bill identities are not unique.")
    book = load_workbook(args.workbook, read_only=True, data_only=True, keep_links=False)
    review, summaries = [], []
    try:
        for sheet in book:
            summaries.append(import_sheet(sheet, state, accounts, bills, review, batch))
    finally:
        book.close()
    intervals = sorted(interval for interval, _ in summaries)
    if len(intervals) != 2 or date.fromisoformat(intervals[0][1]) + timedelta(days=1) != date.fromisoformat(intervals[1][0]) or date.fromisoformat(intervals[1][1]) + timedelta(days=1) != date.fromisoformat(state["coverageStart"]["invoice"]):
        raise ValueError("The invoice history is not contiguous with the existing report.")
    if any(state[key] != value for key, value in previous.items()):
        raise ValueError("Non-invoice workspace content changed while staging.")
    # Reconciled export totals include held rows, so earlier years remain partial coverage.
    with args.output.open("x", encoding="utf-8") as target:
        json.dump(state, target, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    with args.review.open("x", encoding="utf-8") as target:
        json.dump(review, target, ensure_ascii=False, indent=2)
    print(json.dumps({"workspace_revision": sha256(original).hexdigest(),
                      "added": sum(counts["added"] for _, counts in summaries),
                      "new_customers": sum(counts["new_customers"] for _, counts in summaries),
                      "review": len(review),
                      "years": [{"from": interval[0], "to": interval[1], **counts} for interval, counts in summaries]}))


if __name__ == "__main__":
    main()
