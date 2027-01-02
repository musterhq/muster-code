"""The *_db.py tests take their sites from the caller and refuse a site that is not marked for tests."""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
frappe = sys.modules["frappe"] = MagicMock()
import sites_db


class DisposableSites(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        self.configs = {"test-pg.localhost": {"allow_tests": 1}, "erp.example.com": {}}
        frappe.init.side_effect = lambda site: setattr(frappe, "conf", self.configs[site])

    # Spec: MUS-SPEC-13-1339H
    def test_sites_come_from_arguments_or_the_environment(self):
        with patch.object(sys, "argv", ["x.py", "sync", "a.localhost", "b.localhost"]), patch.dict(os.environ, {"MUSTER_TEST_SITES": "env.localhost"}):
            self.assertEqual(sites_db.sites(flags=("sync",)), ["a.localhost", "b.localhost"])
        with patch.object(sys, "argv", ["x.py", "sync"]), patch.dict(os.environ, {"MUSTER_TEST_SITES": " c.localhost, d.localhost ,"}):
            self.assertEqual(sites_db.sites(flags=("sync",)), ["c.localhost", "d.localhost"])
        with patch.object(sys, "argv", ["x.py"]), patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(SystemExit) as stop:
                sites_db.sites()
            self.assertIn("MUSTER_TEST_SITES", str(stop.exception))

    # Spec: MUS-SPEC-13-1339H
    def test_a_site_without_allow_tests_is_refused_before_connecting(self):
        with self.assertRaises(SystemExit) as stop:
            sites_db.connect("erp.example.com")
        self.assertIn("not a test site", str(stop.exception))
        frappe.connect.assert_not_called()
        frappe.destroy.assert_called_once()
        sites_db.connect("test-pg.localhost")
        frappe.connect.assert_called_once()

    def test_no_test_pins_one_machine(self):
        for path in Path(__file__).resolve().parent.glob("*_db.py"):
            text = path.read_text(encoding="utf-8")
            for fixed in ("55468", "maria.sock", "127.0.0.1", "muster.localhost", "operations.localhost"):
                self.assertNotIn(fixed, text, path.name)


if __name__ == "__main__":
    unittest.main()
