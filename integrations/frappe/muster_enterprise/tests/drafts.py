"""Owner isolation, history, optimistic editing and real export checks."""
import base64
from datetime import datetime
from io import BytesIO
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

from docx import Document
from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
frappe.whitelist = lambda **kwargs: lambda fn: fn
frappe.throw.side_effect = PermissionError("Denied")
frappe.PermissionError = PermissionError
from muster_enterprise import api, drafts

records = []


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__

    def insert(self, **kwargs):
        self.name = f"r{len(records)}"
        self.creation = datetime(2026, 12, 26, 9, 13, len(records))
        self.owner = frappe.session.user
        records.append(self)
        return self


def all_rows(kind, filters, **kwargs):
    def matches(value, expected):
        return value in expected[1] if isinstance(expected, list) else value == expected
    return [r for r in reversed(records) if r.doctype == kind and all(matches(r.get(k), v) for k, v in filters.items())]


class Drafts(unittest.TestCase):
    def setUp(self):
        records.clear()
        self.site = Row(site_id="site", organisation_name="Harbour Works")
        self.row = Row(name="north", allow_drafts=1)
        frappe.session.user = "buyer"
        def access(workspace, mode):
            self.assertEqual(mode, "Drafts")
            return self.site, frappe.session.user, self.row
        api.access = access
        def value(kind, filters, fieldname=None, **kwargs):
            row = next(iter(all_rows(kind, filters if isinstance(filters, dict) else {"name": filters})), None)
            return row if kwargs.get("as_dict") else row and row.get(fieldname)
        frappe.get_doc.side_effect = Row
        frappe.get_all.side_effect = all_rows
        frappe.db.get_value.side_effect = value
        frappe.db.set_value.side_effect = lambda kind, name, fields: value(kind, name, as_dict=True).update(fields)

    def save(self, kind="letter", previous=None, body="First version"):
        draft = previous or {}
        return drafts.save("north", kind, "Delivery arrangements", "Northline Supply", body,
                           "Internal note", draft.get("id", ""), draft.get("base", ""))["rows"][0]

    # Spec: MUS-SPEC-13-1111B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1111b)
    def test_edit_history_and_stale_writes(self):
        first = self.save()
        second = self.save(previous=first, body="Revised")
        self.assertNotEqual(first["base"], second["base"])
        with self.assertRaises(PermissionError):
            self.save(previous=first, body="stale")
        with self.assertRaises(PermissionError):
            self.save("email", second)
        self.assertEqual(drafts.load("north", first["id"])["rows"], [second])
        self.assertEqual(drafts.load("north", first["id"], first["base"])["rows"], [first])
        history = drafts.history("north", first["id"])["rows"]
        self.assertEqual([r["base"] for r in history], [second["base"], first["base"]])
        self.assertNotIn("body", history[0])
        self.assertEqual(len(drafts.list_drafts("north")["rows"]), 1)
        other = self.save("sheet")
        with self.assertRaises(PermissionError):
            drafts.load("north", other["id"], first["base"])

    # Spec: MUS-SPEC-13-1111B
    def test_owner_site_workspace_and_kind_boundaries(self):
        for kind in ("letter", "report", "email", "minutes", "sheet", "slides"):
            item = self.save(kind, body="a" * 50000)
            self.assertEqual(len(item["body"]), 50000)
        with self.assertRaises(PermissionError):
            self.save("other")
        with self.assertRaises(PermissionError):
            self.save(body="a" * 50001)
        with self.assertRaises(PermissionError):
            drafts.export("north", item["id"], item["base"], "pdf")
        frappe.session.user = "manager"
        self.assertEqual(drafts.list_drafts("north")["rows"], [])
        for read in (drafts.load, drafts.history):
            with self.assertRaises(PermissionError):
                read("north", item["id"])
        with self.assertRaises(PermissionError):
            self.save("slides", item)
        frappe.session.user = "buyer"
        self.site.site_id = "another"
        with self.assertRaises(PermissionError):
            drafts.load("north", item["id"])
        self.site.site_id = "site"
        self.row.name = "office"
        with self.assertRaises(PermissionError):
            drafts.load("office", item["id"])
        self.row.allow_drafts = 0
        with self.assertRaises(PermissionError):
            drafts.list_drafts("office")

    # Spec: MUS-SPEC-13-1111B
    def test_export_selected_version_only(self):
        for kind in ("letter", "report", "minutes", "email"):
            body = "Please confirm the delivery date for the north quay.\n\nCafé equipment needs a covered vehicle."
            if kind == "report":
                body += "\n\n" + ("Item follow-up.\n" * 100) + "Final line."
            first = self.save(kind, body=body)
            self.save(kind, first, body="Later edits")
            for fmt in ("pdf", "docx"):
                out = drafts.export("north", first["id"], first["base"], fmt)["rows"][0]
                raw = base64.b64decode(out["data"], validate=True)
                if os.getenv("MUSTER_REVIEW_EXPORTS"):
                    (Path(os.environ["MUSTER_REVIEW_EXPORTS"]) / f"{kind}.{fmt}").write_bytes(raw)
                if fmt == "pdf":
                    text = "\n".join(p.extract_text() for p in PdfReader(BytesIO(raw)).pages)
                else:
                    text = "\n".join(p.text for p in Document(BytesIO(raw)).paragraphs)
                self.assertIn("Café equipment", text)
                self.assertNotIn("Internal note", text)
                self.assertNotIn("Later edits", text)
                if kind == "report":
                    self.assertIn("Final line.", text)


if __name__ == "__main__":
    unittest.main()
