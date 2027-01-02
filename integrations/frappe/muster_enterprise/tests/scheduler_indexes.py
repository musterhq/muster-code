"""Composite indexes for the scheduler and budget queries exist after install and every migrate."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
from muster_enterprise import indexes, install  # noqa: E402

DOCTYPES = ROOT / "muster_enterprise" / "muster_enterprise" / "doctype"


class SchedulerIndexes(unittest.TestCase):
    # Spec: MUS-SPEC-13-1504L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504l)
    def test_dispatch_capacity_and_budget_queries_have_composite_indexes(self):
        frappe.reset_mock()
        frappe.db.table_exists.side_effect = lambda doctype: doctype != "Muster Computer Usage"
        indexes.ensure()
        made = {(c.args[0], tuple(c.args[1])) for c in frappe.db.add_index.call_args_list}
        names = [c.kwargs["index_name"] for c in frappe.db.add_index.call_args_list]
        self.assertEqual(len(names), len(set(names)), "PostgreSQL index names are unique per schema")
        self.assertTrue(all(len(n) <= 63 for n in names))
        self.assertIn(("Muster Delegated Work", ("workspace", "state", "lease_expires")), made)
        self.assertIn(("Muster Delegated Work", ("state", "modified")), made)
        self.assertIn(("Muster Delegated Work", ("employee", "parent_work")), made)
        for ledger in ("Muster Message", "Muster Project Message", "Muster Native Run", "Muster Resident Turn"):
            self.assertIn((ledger, ("owner", "workspace", "sent_day")), made)
        self.assertFalse(any(d == "Muster Computer Usage" for d, _ in made), "a missing table is skipped")
        # Every indexed column is a real field (or a standard column) of its doctype.
        for doctype, fields in made:
            folder = doctype.lower().replace(" ", "_")
            names = {f["fieldname"] for f in json.loads((DOCTYPES / folder / (folder + ".json")).read_text())["fields"]}
            self.assertLessEqual(set(fields) - {"owner", "modified", "creation"}, names, doctype)

    # Spec: MUS-SPEC-13-1504L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504l)
    def test_indexes_are_ensured_on_every_migrate_even_when_setup_is_done(self):
        frappe.reset_mock()
        frappe.db.table_exists.side_effect = lambda doctype: True
        frappe.get_single.return_value = MagicMock(site_id="acme", oauth_client="desktop", mobile_client="mobile")
        install.setup()
        self.assertTrue(frappe.db.add_index.called)
        frappe.get_single.return_value.save.assert_not_called()


if __name__ == "__main__":
    unittest.main()
