"""Exercise private annotations against the document workflow's actual signed IDs."""
import unittest
from datetime import datetime
from unittest.mock import patch

import documents as fixtures
from documents import Row, frappe
from muster_enterprise import notes


class Annotations(unittest.TestCase):
    def setUp(self):
        self.draft = fixtures.Drafts()
        self.draft.setUp()
        self.draft.row.allow_annotations = 1
        self.id = self.draft.prepare()
        self.records = []
        order = frappe.get_doc.side_effect
        def get_doc(data, *args):
            if isinstance(data, str):
                return order(data, *args)
            self.assertEqual(data["doctype"], "Muster Annotation")
            def insert(**kwargs):
                self.records.append(Row(data, name=f"n{len(self.records)}", owner=self.draft.user,
                                        creation=datetime(2026, 12, 26)))
            return Row(insert=insert)
        def get_all(doctype, filters, **kwargs):
            self.assertEqual(doctype, "Muster Annotation")
            return [r for r in self.records if all(r[k] == v for k, v in filters.items())]
        def lookup(doctype, filters, fieldname, **kwargs):
            row = next(iter(get_all(doctype, filters)), None)
            return row and row[fieldname]
        frappe.get_doc.side_effect = get_doc
        frappe.get_all.side_effect = get_all
        frappe.db.get_value.side_effect = lookup
        frappe.delete_doc.side_effect = lambda kind, name, **kwargs: self.records.remove(
            get_all(kind, {"name": name})[0])

    def read(self, token):
        return notes.annotations("north", token)["rows"]

    # Spec: MUS-SPEC-13-1110C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1110c)
    def test_private_notes_survive_reopening_same_revision_only(self):
        result = notes.annotate("north", self.id, "Page 1", "  Check freight.  ", "pdf")
        row, = result["rows"]
        self.assertEqual(row, dict(id="n0", anchor="Page 1", body="Check freight.",
                                   format="pdf", creation="2026-12-26 00:00:00"))
        self.assertEqual(self.read(self.draft.prepare()), [row])
        self.assertEqual(self.read(self.draft.prepare("site")), [])
        self.draft.user = "manager"
        with self.assertRaises(PermissionError):
            self.read(self.id)
        other = self.draft.prepare()
        self.assertEqual(self.read(other), [])
        with self.assertRaises(PermissionError):
            notes.delete_annotation("north", other, row["id"])
        self.draft.user = "buyer"
        self.assertEqual(notes.delete_annotation("north", self.id, row["id"])["rows"], [])

    # Spec: MUS-SPEC-13-1110C
    def test_permission_revocation_source_change_and_expiry(self):
        notes.annotate("north", self.id, "Cell A3", "Check price", "xlsx")
        with patch("time.time", return_value=1):
            expired = self.draft.prepare()
        for key in (expired, self.id + "!"):
            with self.assertRaises(PermissionError):
                self.read(key)
        for record, key, value in ((self.draft.row, "allow_annotations", 0),
                                   (self.draft.row, "allow_documents", 0),
                                   (self.draft.doc, "readable", False),
                                   (self.draft.doc, "modified", "2026-12-27 10:00:00"),
                                   (self.draft.site, "site_id", "different")):
            with patch.dict(record, {key: value}):
                with self.assertRaises(PermissionError):
                    self.read(self.id)
                with self.assertRaises(PermissionError):
                    notes.delete_annotation("north", self.id, "n0")
                with self.assertRaises(PermissionError):
                    notes.annotate("north", self.id, "Row 2", "Old", "docx")
        self.draft.doc.modified = "2026-12-27 10:00:00"
        self.assertFalse(self.read(self.draft.prepare()))
        self.assertEqual(len(self.records), 1)

    # Spec: MUS-SPEC-13-1110C
    def test_anchors_and_length(self):
        for anchor, fmt in (("Document", "pdf"), ("Row 1", "docx"), ("Row 5", "xlsx"), ("Cell A5", "xlsx")):
            notes.annotate("north", self.id, anchor, "a" * 1000, fmt)
        for anchor, body, fmt in (("Document", " ", "pdf"), ("Page 0", "X", "pdf"),
                                  ("Row 2", "X" * 1001, "docx"), ("Cell A0", "X", "xlsx"),
                                  ("https://invalid", "X", "pdf"), ("Document", "X", "html")):
            with self.assertRaises(PermissionError):
                notes.annotate("north", self.id, anchor, body, fmt)
        self.assertEqual(len(self.read(self.id)), 4)


if __name__ == "__main__":
    unittest.main()
