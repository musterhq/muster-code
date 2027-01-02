# Spec: MUS-SPEC-13-1338M
"""The Python evidence checker gives the expected answer for every shared case in fixtures/evidence_vectors.json.
packages/agent-app/tests/evidence-vectors-1338.test.ts runs the same cases against the TypeScript checker."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
from muster_enterprise import project_worker as worker

CASES = json.loads((Path(__file__).parent / "fixtures" / "evidence_vectors.json").read_text())["cases"]


class EvidenceVectors(unittest.TestCase):
    # Spec: MUS-SPEC-13-1338M
    def test_every_shared_case(self):
        self.assertGreater(len(CASES), 30)
        for case in CASES:
            with self.subTest(case["why"], text=case["text"]):
                self.assertEqual(worker.unverified(case["text"], case["tests"]), case["unverified"])
                if not case["tests"]:
                    self.assertEqual(worker.missing_evidence(case["text"]), case["unverified"])


if __name__ == "__main__":
    unittest.main()
