"""Render real A4 files. Set MUSTER_REVIEW_EXPORTS to retain the review samples."""
from io import BytesIO
import os
from pathlib import Path
import sys
import unittest

from docx import Document
from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from muster_enterprise import print_pack


def sample(kind, count):
    names = ["Cable tray, galvanised steel", "Conduit fittings, 25 mm", "Weatherproof junction box"]
    values = []
    for i in range(count):
        item = names[i % 3] if count <= 3 else f"{i+1:03}  " + names[i % 3]
        row = [item, "4", "pcs"]
        if kind == "order":
            row += ["105.50", "422.00"]
        else:
            row += ["2027-01-08", "0" if kind == "handover" else "North store"]
        values.append(row)
    return dict(kind=kind, source_id="PUR-2026-0481", company="Harbour Works", project="North quay upgrade",
                supplier="Northline Supply", transaction_date="2026-12-24", currency="USD",
                updated="2026-12-26 09:13:12.000000", status="DRAFT", order_status="Draft",
                grand_total=str(count*422+30) if kind == "order" else None, values=values)


class PrintPack(unittest.TestCase):
    def render(self, data, name):
        pdf = print_pack.pdf(data)
        docx = print_pack.word(data)
        if os.getenv("MUSTER_REVIEW_EXPORTS"):
            path = Path(os.environ["MUSTER_REVIEW_EXPORTS"])
            (path / (name + ".pdf")).write_bytes(pdf)
            (path / (name + ".docx")).write_bytes(docx)
        pages = PdfReader(BytesIO(pdf)).pages
        word = Document(BytesIO(docx))
        for page in pages:
            self.assertAlmostEqual(float(page.mediabox.width), 595, delta=1)
            self.assertIn("DRAFT", page.extract_text())
            self.assertIn(data["source_id"], page.extract_text())
        self.assertAlmostEqual(word.sections[0].page_width.mm, 210, delta=0.1)
        self.assertEqual(len(word.tables[0].rows), len(data["values"]) + 1)
        self.assertEqual(word.tables[0].cell(1, 0).text, data["values"][0][0])
        return [page.extract_text() for page in pages], word

    # Spec: MUS-SPEC-13-1107A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1107a)
    def test_review_receipt_and_site_forms(self):
        for kind in ("order", "handover", "site"):
            pages, doc = self.render(sample(kind, 3), kind)
            self.assertEqual(len(pages), 1)
            words = " ".join(p.text for p in doc.paragraphs)
            for term in ["Harbour Works", "24 Dec 2026", "Signature", "Date", "Northline Supply"]:
                self.assertIn(term, pages[0])
                self.assertIn(term, words + " " + doc.sections[0].header.paragraphs[0].text)
            if kind == "order":
                for term in ["1,266.00", "30.00", "1,296.00"]:
                    self.assertIn(term, pages[0])
            else:
                self.assertNotIn("USD", pages[0])
                self.assertIn("Condition", pages[0])

    # Spec: MUS-SPEC-13-1107A
    def test_multipage_and_long_values(self):
        data = sample("handover", 100)
        data["values"][-1][0] = "Final delivery – Café <img src='file:///private/x'>"
        pages, _ = self.render(data, "overflow")
        self.assertGreater(len(pages), 2)
        self.assertIn("Final delivery", pages[-1])
        self.assertIn("Signature", pages[-1])
        data = sample("order", 10)
        data["values"][0][0] = "Pipe flange " + "X" * 100
        data["supplier"] = "Équipements industriels du port et fournitures pour installations électriques"
        data["company"] = "Coastal engineering and marine infrastructure procurement department"
        pages, _ = self.render(data, "long-order")
        self.assertIn("010", pages[-1])
        self.assertIn("Signature", pages[-1])


if __name__ == "__main__":
    unittest.main()
