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
        expected = ["muster_enterprise.patches.work_guidance", "muster_enterprise.patches.settings_from_site_config"]
        self.assertEqual(upstream_patches(PATCHES), expected)
        self.assertEqual(list(parser["post_model_sync"]), expected)


if __name__ == "__main__":
    unittest.main()
