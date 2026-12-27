import json
import unittest
from pathlib import Path

DOCTYPE_JSON = Path(__file__).with_name("muster_whatsapp_group_member.json")


class TestMusterWhatsAppGroupMemberSchema(unittest.TestCase):
	def setUp(self):
		self.doctype = json.loads(DOCTYPE_JSON.read_text())
		self.fields = {field["fieldname"]: field for field in self.doctype["fields"]}

	def test_approved_ms_is_read_only_long_int(self):
		self.assertEqual(self.fields["approved_ms"]["fieldtype"], "Long Int")
		self.assertEqual(self.fields["approved_ms"].get("read_only"), 1)
		self.assertEqual(self.fields["approved_by"].get("read_only"), 1)

	def test_trust_checks_default_off(self):
		for fieldname in ("verified", "approved", "revoked"):
			with self.subTest(fieldname=fieldname):
				self.assertEqual(self.fields[fieldname]["fieldtype"], "Check")
				self.assertEqual(str(self.fields[fieldname].get("default")), "0")

	def test_system_manager_only(self):
		self.assertEqual({p["role"] for p in self.doctype["permissions"]}, {"System Manager"})


if __name__ == "__main__":
	unittest.main()
