"""Spec: MUS-SPEC-13-1123R. Offline check of the isolated site acceptance workflow; all data synthetic."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
frappe = sys.modules["frappe"] = Mock()
frappe.PermissionError = PermissionError
import acceptance_site


def fake(allow):
    frappe.reset_mock(side_effect=True)
    frappe.conf = {"allow_tests": allow}
    frappe.get_all.return_value = []
    frappe.get_installed_apps.return_value = ["frappe"]
    frappe.db = Mock()
    return frappe


class Workflow(unittest.TestCase):
    # Spec: MUS-SPEC-13-1123R
    def test_every_case_passes_and_the_transaction_is_rolled_back(self):
        site = fake(True)
        results = acceptance_site.run(site)
        self.assertEqual({name for name, ok in results if not ok}, set())
        self.assertGreaterEqual(len(results), 8)
        site.db.rollback.assert_called()
        site.db.commit.assert_not_called()

    # Spec: MUS-SPEC-13-1123R
    def test_refuses_a_site_not_marked_for_tests(self):
        site = fake(False)
        with self.assertRaises(PermissionError):
            acceptance_site.run(site)
        site.db.rollback.assert_not_called()

    # Spec: MUS-SPEC-13-1123R
    def test_product_code_has_no_synthetic_tenant_or_sector_match(self):
        root = Path(acceptance_site.__file__).resolve().parents[1] / "muster_enterprise"
        names = ("northwind", "technology", "construction")
        for path in [*root.glob("*.py")]:
            text = path.read_text().casefold()
            self.assertFalse([n for n in names if f'"{n}"' in text or f"'{n}'" in text], path.name)


if __name__ == "__main__":
    unittest.main()
