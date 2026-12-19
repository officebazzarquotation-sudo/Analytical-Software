"""Verify and stage a real item-wise workbook without changing its source or the active workspace."""
from argparse import ArgumentParser
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
from pathlib import Path
import csv
import json
import re
from openpyxl import load_workbook

HEADERS = ("bill no", "bill date", "bill no", "product name", "r/i", "qty", "rate", "product amount")
REVIEW_HEADERS = ("Worksheet", "Source row", "Party name", "Bill No A", "Bill date", "Bill No C",
                  "Product name", "R/I", "Qty", "Rate", "Product amount", "Outcome", "Reason")

def text(value):
    return "" if value is None else str(value).strip()

def normalized(value):
    return " ".join(text(value).split()).casefold()

def iso_day(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    return value.isoformat()

def money(value):
    if type(value) not in (int, float):
        raise ValueError("Missing or invalid rate or product amount.")
    amount = Decimal(str(value))
    if not amount.is_finite() or amount < 0:
        raise ValueError("Negative or invalid rate or product amount.")
    return int((amount * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

def scrub(value):
    if isinstance(value, str) and (value[:1] in ("\t", "\r", "\n") or re.match(r"\s*[=+@-]", value)):
        return "'" + value
    return value

def report_sections(workbook):
    for position, sheet in enumerate(workbook, 1):
        stream = enumerate(sheet.iter_rows(min_col=1, max_col=8, values_only=True), 1)
        interval = None
        for row, values in stream:
            if tuple(normalized(value) for value in values) == HEADERS:
                break
            dates = re.findall(r"\b\d{2}/\d{2}/\d{4}\b", text(values[0]))
            if len(dates) == 2:
                interval = tuple(datetime.strptime(day, "%d/%m/%Y").date().isoformat() for day in dates)
        else:
            raise ValueError(f"Worksheet {position} has no verified item report header.")
        if not interval or interval[0] > interval[1]:
            raise ValueError(f"Worksheet {position} has no valid report interval.")
        yield position, interval, stream

def snapshots(source, state, batch):
    invoices = {entry["source"]["billNo"]: entry["source"] for entry in state["invoices"]}
    products = {normalized(entry["name"]): entry for entry in state["products"]}
    product_ids = {entry["id"] for entry in products.values()}
    items, review, summaries, intervals = [], [], [], []
    existing_ids = {entry["id"] for entry in state["invoiceItems"]}
    start, end = state.get("coverageStart", {}).get("invoice", ""), state["coverage"]["invoice"]
    workbook = load_workbook(source, read_only=True, data_only=True, keep_links=False)
    try:
        for position, interval, stream in report_sections(workbook):
            if not start or not end or not start <= interval[0] <= interval[1] <= end:
                raise ValueError(f"Worksheet {position} is outside the imported invoice coverage.")
            if any(interval[0] <= b and a <= interval[1] for a, b in intervals):
                raise ValueError("The item workbook contains overlapping worksheet periods.")
            for run in state["imports"]:
                if run["reportType"] == "items" and run.get("reportedFrom") and run.get("reportedTo"):
                    if interval[0] <= run["reportedTo"] and run["reportedFrom"] <= interval[1]:
                        raise ValueError("This interval overlaps an existing item import. Review the overlap before importing.")
            intervals.append(interval)
            counts = Counter()
            source_value = 0
            source_subtotals = []
            heading = ""
            for row_number, row in stream:
                bill_a, bill_day, bill_c, product_name, marker, quantity, rate, amount = row
                if not any(row):
                    continue
                if bill_a and all(value in (None, "") for value in row[1:]):
                    heading = text(bill_a)
                    continue
                if normalized(product_name) in {"total", "subtotal", "sub total", "grand total"} and not bill_a and not bill_day:
                    source_subtotals.append(money(amount))
                    continue
                if not isinstance(bill_day, date):
                    raise ValueError(f"Unrecognized record on worksheet {position}, row {row_number}.")
                counts["total"] += 1
                day = iso_day(bill_day)
                if not interval[0] <= day <= interval[1]:
                    raise ValueError(f"Item date outside worksheet {position} interval at row {row_number}.")
                if amount is not None:
                    source_value += money(amount)
                a, c, kind = text(bill_a), text(bill_c), text(marker)
                iv = invoices.get(a)
                outcome = "review"
                if type(quantity) not in (float, int) or quantity <= 0 or not normalized(product_name):
                    outcome, reason = "rejected", "Missing or invalid product name or quantity."
                elif rate is None or amount is None:
                    outcome, reason = "rejected", "Missing rate or product amount."
                elif kind != "I":
                    reason = "R/I flag is not covered by the verified invoice mapping."
                elif not iv and not invoices.get(c):
                    outcome, reason = "unmatched", "Neither bill reference was found in the invoice workspace."
                elif not a or a != c or not iv:
                    reason = "The two bill references do not identify the same saved invoice."
                elif normalized(heading) != normalized(iv["partyName"]):
                    reason = "The party name does not agree with the saved invoice."
                elif day != iv["billDate"]:
                    reason = "The item report bill date differs from the saved invoice date."
                else:
                    outcome, reason = "ready", ""
                if outcome != "ready":
                    counts[outcome] += 1
                    review.append((position, row_number, heading, a, day, c, product_name, kind, quantity, rate, amount, outcome, reason))
                    continue
                key = normalized(product_name)
                product = products.get(key)
                if not product:
                    product_id = "product-" + sha256(key.encode("utf-8")).hexdigest()[:24]
                    if product_id in product_ids:
                        raise ValueError("A product identifier conflict needs review.")
                    product_ids.add(product_id)
                    product = {"id": product_id, "name": " ".join(text(product_name).split()), "normalizedName": key,
                               "categoryId": "unclassified", "nature": "Unclassified", "unit": None, "active": True}
                    products[key] = product
                item_id = f"{batch}:{position}:{row_number}"
                if item_id in existing_ids:
                    counts["duplicates"] += 1
                    continue
                existing_ids.add(item_id)
                item_amount = money(amount)
                items.append({"id": item_id, "invoiceBillNo": a, "productId": product["id"], "quantity": quantity,
                              "ratePaise": money(rate), "amountPaise": item_amount, "source": {
                                  "billNoA": a, "billNoC": c, "ri": kind, "billDate": day,
                                  "sheet": position, "row": row_number, "batch": batch,
                              }})
                counts["added"] += 1
                counts["accepted_value_paise"] += item_amount
            if not source_subtotals or abs(source_subtotals[-1] - source_value) > 1:
                raise ValueError(f"Worksheet {position} line amounts do not reconcile to its export total.")
            summaries.append({"worksheet": position, "from": interval[0], "to": interval[1], **counts})
    finally:
        workbook.close()
    if not items:
        raise ValueError("No verified item records were found.")
    intervals.sort()
    reported_from, reported_to = intervals[0][0], intervals[-1][1]
    continuous = all(date.fromisoformat(a[1]) + timedelta(days=1) == date.fromisoformat(b[0])
                     for a,b in zip(intervals, intervals[1:]))
    totals = Counter()
    for summary in summaries:
        for key in ("total", "added", "review", "unmatched", "rejected", "duplicates"):
            totals[key] += summary.get(key, 0)
    if totals["total"] != sum(totals[key] for key in ("added", "review", "unmatched", "rejected", "duplicates")):
        raise ValueError("The accepted and review records do not reconcile to the source row count.")
    run = {"id": batch, "fileName": "Partywise/Itemwise Detail Report", "reportType": "items",
           "importedAt": datetime.now(timezone.utc).isoformat(), **totals,
           "reportedFrom": reported_from, "reportedTo": reported_to,
           "latestTransaction": max(item["source"]["billDate"] for item in items)}
    if continuous and len(items) == totals["total"] and not state["coverage"]["items"]:
        state["coverage"]["items"] = reported_to
        state.setdefault("coverageStart", {})["items"] = reported_from
        run["coverageThrough"] = reported_to
    state["products"] = list(products.values())
    if not any(entry["id"] == "unclassified" for entry in state["categories"]):
        state["categories"].append({"id": "unclassified", "name": "Unclassified"})
    state["invoiceItems"].extend(items)
    state["imports"].insert(0, run)
    return review, summaries, totals

def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", type=Path, required=True)
    parser.add_argument("--workspace", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--review", type=Path, required=True)
    args = parser.parse_args()
    if args.output.resolve() == args.workspace.resolve():
        raise ValueError("Use a separate staging path.")
    original = args.workspace.read_bytes()
    state = json.loads(original)
    if state.get("mode") != "live":
        raise ValueError("The current snapshot is not a real workspace.")
    batch = "itemwise-" + sha256(args.workbook.read_bytes()).hexdigest()[:24]
    if any(run["id"] == batch for run in state["imports"]):
        raise ValueError("This workbook is already recorded in Import History.")
    review, summaries, totals = snapshots(args.workbook, state, batch)
    with args.output.open("x", encoding="utf-8") as target:
        json.dump(state, target, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    if review:
        with args.review.open("x", encoding="utf-8-sig", newline="") as target:
            writer = csv.writer(target)
            writer.writerow(REVIEW_HEADERS)
            writer.writerows(tuple(scrub(value) for value in row) for row in review)
    print(json.dumps({**totals, "products": len(state["products"]), "months": summaries,
                      "verified_invoice_count": len({item["invoiceBillNo"] for item in state["invoiceItems"] if item["source"]["batch"] == batch}),
                      "workspace_revision": sha256(original).hexdigest()}))

if __name__ == "__main__":
    main()
