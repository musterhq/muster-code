"""patches.txt must satisfy the Frappe 16 patch parser used by install_app and migrate."""
import configparser
import unittest
from pathlib import Path

PATCHES = Path(__file__).resolve().parents[1] / "muster_enterprise" / "patches.txt"


def upstream_patches(path):
    """Mirror of frappe.modules.patch_handler.parse_as_configfile with no patch_type."""
    parser = configparser.ConfigParser(allow_no_value=True)
    parser.optionxform = str
    parser.read(path)
    if not parser.sections():
        return []
    return list(parser["pre_model_sync"]) + list(parser["post_model_sync"])


class Patches(unittest.TestCase):
    def test_both_sections_parse_for_install_and_migrate(self):
        parser = configparser.ConfigParser(allow_no_value=True)
        parser.optionxform = str
        parser.read(PATCHES)
        self.assertEqual(parser.sections(), ["pre_model_sync", "post_model_sync"])
        expected = ["muster_enterprise.patches.work_guidance", "muster_enterprise.patches.delegation_waiting"]
        self.assertEqual(upstream_patches(PATCHES), expected)
        self.assertEqual(list(parser["post_model_sync"]), expected)

    def test_open_parents_with_open_parts_move_to_waiting(self):
        import sys
        from unittest.mock import MagicMock
        sys.path.insert(0, str(PATCHES.parents[1]))
        frappe = sys.modules["frappe"] = MagicMock()
        rows = {"P": dict(state="open", parent_work=""), "Q": dict(state="open", parent_work=""),
                "A": dict(state="paused", parent_work="P"), "B": dict(state="handed_back", parent_work="Q")}

        def get_all(doctype, filters, pluck):
            if "parent_work" in filters:
                return [r["parent_work"] for r in rows.values() if r["parent_work"] and r["state"] not in filters["state"][1]]
            return [n for n, r in rows.items() if r["state"] == "open" and n in filters["name"][1]]
        frappe.get_all.side_effect = get_all
        frappe.db.set_value.side_effect = lambda d, name, field, value, **kw: rows[name].update({field: value})
        from muster_enterprise.patches import delegation_waiting
        delegation_waiting.execute()
        self.assertEqual((rows["P"]["state"], rows["Q"]["state"]), ("waiting", "open"))


if __name__ == "__main__":
    unittest.main()
