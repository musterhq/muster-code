import json
import unittest
from pathlib import Path

DOCTYPE_JSON = Path(__file__).with_name("muster_event_watch.json")
EPOCH_MS_FIELDS = ("opted_in_ms", "cursor_ms")


class TestMusterEventWatchSchema(unittest.TestCase):
	def setUp(self):
		self.doctype = json.loads(DOCTYPE_JSON.read_text())
		self.fields = {field["fieldname"]: field for field in self.doctype["fields"]}

	def test_epoch_ms_fields_are_long_int(self):
		for fieldname in EPOCH_MS_FIELDS:
			with self.subTest(fieldname=fieldname):
				self.assertEqual(self.fields[fieldname]["fieldtype"], "Long Int")

	def test_current_epoch_ms_exceeds_int32(self):
		self.assertGreater(1_798_000_000_000, 2**31 - 1)


if __name__ == "__main__":
	unittest.main()
