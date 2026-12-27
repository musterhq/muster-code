"""Exercise native Excel exports using PO data already filtered by ERP permissions."""
import io
import os
import sys
import unittest
from copy import deepcopy
from datetime import datetime
from pathlib import Path

from openpyxl import load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from muster_enterprise.workbook import sheet


def fixture(kind="order"):
    # Synthetic, deliberately mixed units and an ERP-adjusted line.
    items = [
        ["Galvanised anchor bolts (M16)", "36", "Nos", "18.50", "666.00"],
        ["Concrete curing compound", "8.5", "L", "12.45", "105.83"],
        ["Steel mesh panels", "12", "Nos", "86.00", "1032.00"],
        ["High-visibility marking tape", "3", "Roll", "15.00", "44.98"],
    ]
    columns = ["Item", "Quantity", "Unit", "Rate (USD)", "Amount (USD)"]
    name = {"order": "Purchase order", "handover": "Delivery handover", "site": "Site materials schedule"}[kind]
    if kind != "order":
        columns[3:] = ["Due", "Received" if kind == "handover" else "Warehouse"]
        for index, item in enumerate(items):
            item[3:] = [f"2027-01-{index + 4:02d}", ["30", "0", "12", "1"][index]
                        if kind == "handover" else ["North yard", "Stores", "North yard", ""][index]]
    return dict(kind=kind, subtitle="Harbour Works", footer="Draft", status="DRAFT", title=name + " · PUR-0142", order="PUR-0142",
                source_id="PUR-0142", company="Harbour Works", supplier="Northline Supply",
                project="East quay retrofit", transaction_date="2026-12-28", order_status="To Receive",
                updated="2026-12-29 09:41:32", currency="USD" if kind == "order" else "",
                columns=columns, values=items, grand_total="1960.00" if kind == "order" else None)


def build(data, edits=None):
    binary = sheet(data, edits)
    if os.getenv("MUSTER_REVIEW_EXPORTS"):
        (Path(os.environ["MUSTER_REVIEW_EXPORTS"]) / (data["kind"] + ".xlsx")).write_bytes(binary)
    return [load_workbook(io.BytesIO(binary), data_only=flag) for flag in (False, True)]


class Workbooks(unittest.TestCase):
    # Spec: MUS-SPEC-13-1107A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1107a)
    def test_revised_purchase_order_crossfoots_and_preserves_source(self):
        data = fixture()
        saved = deepcopy(data)
        book, values = build(data, {"5": "42", "6": "10.125"})
        self.assertEqual(data, saved)
        self.assertEqual(book.sheetnames, ["Draft", "Review"])
        draft, cached = book.active, values.active
        self.assertEqual([cached[k].value for k in ("B5", "B6", "F5", "E5", "G5", "H5")],
                         [42, 10.125, 36, 666, 777, 111])
        self.assertEqual(cached["G6"].value, 126.06)
        self.assertEqual([cached[k].value for k in ("E9", "E10", "E11", "G9", "G10", "G11", "H11")],
                         [1848.81, 111.19, 1960, 1980.04, 111.19, 2091.23, 131.23])
        self.assertIn("B5", draft["G5"].value)
        self.assertIn("SUM(", draft["G9"].value)
        self.assertEqual(draft["E8"].value, 44.98)
        self.assertTrue(draft["B8"].protection.locked)
        self.assertFalse(draft["B5"].protection.locked)
        self.assertEqual(values["Review"]["C5"].value, 42)
        self.assertIn("Draft!", book["Review"]["C5"].value)
        self.assertTrue(any("tax" in str(c.value).lower() for row in draft for c in row))
        for tab in book:
            self.assertEqual(tab.freeze_panes, "B5")
            self.assertEqual(tab.auto_filter.ref, "A4:H8")
            self.assertEqual(tab.print_title_rows, "$1:$4")
            self.assertTrue(tab.data_validations.count)
            self.assertTrue(tab.protection.sheet)
            # OOXML omits the default fitToWidth="1".
            self.assertTrue(tab.sheet_properties.pageSetUpPr.fitToPage)
            self.assertIn(tab.page_setup.fitToWidth, (None, 1))
            self.assertEqual(tab.page_setup.fitToHeight, 0)

    # Spec: MUS-SPEC-13-1107A
    def test_unsafe_edits_and_adjusted_lines_are_rejected(self):
        for edits in ({"4": "1"}, {"9": "1"}, {"05": "1"}, {"5": "0"}, {"5": "3.0001"},
                      {"5": "1000000000"}, {"5": "-2"}, {"5": "1e2"}, {"5": "2", "8": "4"}):
            with self.subTest(edits=edits), self.assertRaises(ValueError):
                sheet(fixture(), edits)

    # Spec: MUS-SPEC-13-1107A
    def test_receiving_and_site_lists_keep_quantity_dates_and_privacy(self):
        for kind in ("handover", "site"):
            data = fixture(kind)
            book, values = build(data)
            self.assertEqual(book.sheetnames, ["Draft", "Receiving"])
            self.assertEqual(values.active["D5"].value, datetime(2027, 1, 4))
            self.assertEqual(values.active["E5"].value, 30 if kind == "handover" else "North yard")
            receipt = book["Receiving"]
            self.assertFalse(receipt["E5"].protection.locked)
            self.assertIsNone(receipt["E5"].value)
            self.assertIn("E5", receipt["F5"].value)
            self.assertIsNone(values["Receiving"]["F5"].value)
            self.assertFalse(any("USD" in str(c.value) for tab in book for row in tab for c in row))

    # Spec: MUS-SPEC-13-1107A
    def test_withheld_receipts_do_not_become_zero(self):
        data = fixture("handover")
        data["values"][0][4] = ""
        book, values = build(data)
        self.assertIsNone(values.active["E5"].value)
        self.assertEqual(values.active["F5"].value, "Unavailable")
        self.assertNotIn("D5", book["Receiving"]["F5"].value)
        self.assertIn("Check ERP", book["Receiving"]["F5"].value)

    # Spec: MUS-SPEC-13-1107A
    def test_literal_values_and_long_orders(self):
        data = fixture()
        data["values"][0][0] = '=HYPERLINK("https://example.invalid")'
        data["values"] *= 25
        data["supplier"] = "https://example.invalid"
        book = load_workbook(io.BytesIO(sheet(data)))
        self.assertEqual(book.active["A5"].data_type, "s")
        self.assertEqual(book.active.auto_filter.ref, "A4:H104")
        self.assertIn("E104", book.active["E105"].value)
        self.assertFalse(any(c.hyperlink for tab in book for row in tab for c in row))


if __name__ == "__main__":
    unittest.main()
