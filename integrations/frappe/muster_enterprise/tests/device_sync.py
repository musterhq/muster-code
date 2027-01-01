# Spec: MUS-SPEC-13-1178B
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
from muster_enterprise import device_sync


class Devices(unittest.TestCase):
    def setUp(self):
        self.queue=[]
        self.cache={}
        frappe.db.after_commit.add.side_effect=self.queue.append
        frappe.cache.set_value.side_effect=lambda key,value,**kw:self.cache.update({key:value})
        frappe.cache.get_value.side_effect=lambda key,**kw:self.cache.get(key)
        frappe.db.get_single_value.side_effect=lambda dt,k,**kw:0

    def test_private(self):
        device_sync.change(Row(doctype="Muster Message",visibility="Agent",owner="a",body="private"))
        self.assertFalse(self.cache)
        self.queue.pop()()
        self.assertTrue(device_sync.marker("a"))
        self.assertFalse(device_sync.marker("b"))
        self.assertNotIn("private", str(self.cache))
        frappe.db.get_single_value.side_effect=lambda *a,**kw:1
        self.assertFalse(device_sync.marker("a"))

    def test_team(self):
        frappe.db.get_value.return_value="Group"
        frappe.get_all.side_effect=[["a","b","guest","Guest"],[dict(employee="guest",deny_team=1)]]
        device_sync.change(Row(doctype="Muster Message",visibility="Team",workspace="w",owner="a"))
        self.queue.pop()()
        self.assertTrue(device_sync.marker("a"))
        self.assertTrue(device_sync.marker("b"))
        self.assertFalse(device_sync.marker("guest"))
        self.assertFalse(device_sync.marker("Guest"))


if __name__ == '__main__':
    unittest.main()
