"""Real document round trips with an isolated, permission-filtered PO fixture."""
import base64
import io
import json
import os
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import Mock, patch

from cryptography.fernet import Fernet
from docx import Document
from openpyxl import load_workbook
from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.throw.side_effect = PermissionError("Prepare again")
frappe.PermissionError = PermissionError
password = sys.modules["frappe.utils.password"] = Mock()
password.get_encryption_key.return_value = Fernet.generate_key()
from muster_enterprise import api, documents


class Row(dict):
    def __getattr__(self, key):
        if key.startswith("__"):
            raise AttributeError
        return self.get(key)

    __setattr__ = dict.__setitem__


class Order(Row):
    def check_permission(self, mode):
        if mode != "read" or not self.readable:
            raise PermissionError

    def apply_fieldlevel_read_permissions(self):
        for restricted in self.hidden:
            self.pop(restricted, None)
            for item in self["items"]:
                item.pop(restricted, None)


class Drafts(unittest.TestCase):
    def setUp(self):
        self.site, self.user = Row(site_id="harbour"), "buyer"
        self.row = Row(name="north", erp_project="Site operations", erp_company="Harbour Works", allow_documents=1, allow_orders=1)
        self.doc = Order(name="PUR-001", readable=True, hidden=[], company="Harbour Works", supplier="Northline Supply",
                         project="Site operations", transaction_date="2026-12-24", modified="2026-12-26 09:00:00",
                         currency="USD", grand_total=405, items=[Row(item_name="Café delivery kit", qty=3, uom="Nos",
                         rate=125, amount=375, schedule_date="2026-12-31", received_qty=0, warehouse="Dock A")])
        def access(workspace, visibility):
            self.assertEqual(visibility, "Orders")
            return self.site, self.user, self.row
        api.access = access
        frappe.get_doc.side_effect = lambda doctype, key: deepcopy(self.doc)

    def prepare(self, kind="order"):
        result = documents.prepare("north", "PUR-001", kind)
        self.assertEqual(result["site_id"], self.site.site_id)
        key = result["rows"][0]["document_id"]
        self.assertNotIn("PUR-001", key)
        return key

    def read(self, key, fmt="preview"):
        return documents.document("north", key, fmt)["rows"][0]

    def export(self, key, fmt):
        result = self.read(key, fmt)
        data = base64.b64decode(result["data"], validate=True)
        self.assertTrue(result["filename"].endswith("." + fmt))
        if os.getenv("MUSTER_REVIEW_EXPORTS"):
            (Path(os.environ["MUSTER_REVIEW_EXPORTS"]) / result["filename"]).write_bytes(data)
        return io.BytesIO(data)

    # Spec: MUS-SPEC-13-1107A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1107a)
    def test_preview_editable_files_and_pdf_readback(self):
        key = self.prepare()
        result = self.read(key)
        self.assertEqual(result["status"], "DRAFT")
        self.assertEqual((result["source_id"], result["source_type"], result["supplier"]),
                         ("PUR-001", "Purchase Order", "Northline Supply"))
        self.assertEqual(json.loads(result["values"])[0], ["Café delivery kit", "3", "Nos", "125.00", "375.00"])
        self.assertIn("405.00", result["footer"])
        pdf = PdfReader(self.export(key, "pdf"))
        text = pdf.pages[0].extract_text()
        for value in ("Café delivery kit", "405.00", "DRAFT"):
            self.assertIn(value, text)
        word = Document(self.export(key, "docx"))
        self.assertEqual(word.tables[0].cell(1, 0).text, "Café delivery kit")
        workbook = self.export(key, "xlsx")
        sheet = load_workbook(workbook).active
        formulas = [c.value for row in sheet for c in row if c.data_type == "f"]
        self.assertTrue(any("*" in f for f in formulas))
        self.assertTrue(any("SUM(" in f for f in formulas))
        amounts = [c.value for row in load_workbook(workbook, data_only=True).active for c in row]
        self.assertIn(375, amounts)
        self.assertIn(405, amounts)

    # Spec: MUS-SPEC-13-1107A
    def test_scope_expiry_modified_permission_and_forgery(self):
        key = self.prepare()
        for attr, value in (("user", "manager"), ("site", Row(site_id="other"))):
            with patch.object(self, attr, value), self.assertRaises(PermissionError):
                self.read(key)
        with patch("time.time", return_value=1):
            old = self.prepare()
        for invalid in (key + "!", old, "", "not-a-token"):
            with self.assertRaises(PermissionError):
                self.read(invalid)
        for obj, field, value in [(self.doc, "readable", False), (self.doc, "project", "other"),
                                  (self.doc, "company", "other"), (self.row, "allow_documents", 0), (self.row, "allow_orders", 0),
                                  (self.doc, "modified", "2026-12-26 10:00:00"), (self.doc, "hidden", ["rate"])]:
            with patch.dict(obj, {field: value}), self.assertRaises(PermissionError):
                self.read(key, "xlsx")
        self.doc["items"][0].qty = 4
        with self.assertRaises(PermissionError):
            self.read(key)
        with self.assertRaises(PermissionError):
            self.prepare("arbitrary")

    # Spec: MUS-SPEC-13-1107A
    def test_hidden_supplier_is_absent_and_disabled_orders_deny(self):
        self.doc.hidden = ["supplier"]
        draft = self.read(self.prepare())
        self.assertEqual(draft["supplier"], "")
        self.assertNotIn("Northline Supply", str(draft))
        self.row.allow_orders = 0
        with self.assertRaises(PermissionError):
            self.prepare()

    # Spec: MUS-SPEC-13-1107A
    def test_revocation_during_render_and_erp_rounding(self):
        self.doc["items"][0].amount = 374.98
        key = self.prepare()
        workbook = self.export(key, "xlsx")
        sheet = load_workbook(workbook).active
        self.assertEqual(sheet["E5"].value, 374.98)
        self.assertAlmostEqual(sheet["E7"].value, 30.02)
        self.assertEqual(load_workbook(workbook, data_only=True).active["E8"].value, 405)

        def revoke(data):
            self.row.allow_documents = 0
            return b"should not be released"
        with patch.object(documents, "_pdf", side_effect=revoke), self.assertRaises(PermissionError):
            self.read(key, "pdf")

    # Spec: MUS-SPEC-13-1107A
    def test_site_handover_overflow_and_injection(self):
        self.doc["items"] *= 100
        self.doc["items"][0] = Row(self.doc["items"][0], item_name='=HYPERLINK("https://example.invalid")')
        self.doc["items"][-1] = Row(self.doc["items"][-1], item_name="Final delivery <img src='file:///tmp/x'>")
        for kind in ("handover", "site"):
            key = self.prepare(kind)
            result = self.read(key)
            self.assertEqual(len(json.loads(result["values"])), 100)
            self.assertNotIn("405", str(result))
            self.assertNotIn("125.00", str(result))
            book = load_workbook(self.export(key, "xlsx"))
            first = next(c for row in book.active for c in row if str(c.value).startswith("=HYPERLINK"))
            self.assertEqual(first.data_type, "s")
            self.assertIsNone(first.hyperlink)
            word = Document(self.export(key, "docx"))
            self.assertEqual(len(word.tables[0].rows), 101)
            pages = PdfReader(self.export(key, "pdf")).pages
            self.assertGreater(len(pages), 1)
            self.assertIn("Final delivery", pages[-1].extract_text())
            for page in pages:
                self.assertIn("DRAFT", page.extract_text())


if __name__ == "__main__":
    unittest.main()
