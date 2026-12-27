"""thread_computer.verify: actor, opt-in config, expiry, strict correlation and live-state comparison.

Spec: ../THREAD_COMPUTER.md.
"""
import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.PermissionError = PermissionError
for name in ("api", "records"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import thread_computer as tc

USER, WS, TASK = "me@test.invalid", "WS", "TASK-0001"


class Row(dict):
    __getattr__ = dict.get


class Doc:
    def __init__(self, **values):
        self.name, self.values = TASK, values

    def apply_fieldlevel_read_permissions(self):
        pass

    def get(self, key):
        return self.values.get(key)


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


class VerifyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.queue = os.path.join(self.tmp.name, "private", "muster-computer")
        os.makedirs(self.queue, mode=0o700)
        os.chmod(self.queue, 0o700)
        frappe.reset_mock()
        frappe.local.request = None
        frappe.session.user = USER
        frappe.db.get_value.return_value = 1
        frappe.get_roles.return_value = ["Employee"]
        frappe.get_site_path.side_effect = lambda *parts: os.path.join(self.tmp.name, *parts)
        self.config = {"enabled": True, "bindings": [
            {"employee": USER, "workspace": WS, "access_token_encrypted": "enc", "computer": True}]}
        frappe.conf.get.side_effect = lambda key: self.config if key == tc.CONFIG_KEY else None
        tc.api = Mock()
        tc.api.workspaces.return_value = [Row(name=WS, enabled=1, allow_records=1, allow_browser=1)]
        self.doc = Doc(priority="High", status="Open")
        tc.records = Mock()
        tc.records.load.side_effect = lambda row, kind, name: self.doc
        self.clock = Clock()
        tc.time = Mock(time=lambda: 1_800_000_000.0, monotonic=self.clock, sleep=self.sleep)
        self.reply, self.seen = {}, []

    def tearDown(self):
        self.tmp.cleanup()

    def sleep(self, seconds):
        self.assertLessEqual(1 / seconds, 5)
        self.clock.now += seconds
        for item in os.listdir(self.queue):
            if item.endswith(".request.json"):
                path = os.path.join(self.queue, item)
                self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
                with open(path) as handle:
                    request = json.load(handle)
                self.seen.append(request)
                if self.reply is not None:
                    answer = {key: request[key] for key in ("id", "employee", "workspace", "kind", "name")}
                    answer.update(ok=True, priority="High", status="Open")
                    answer.update(self.reply)
                    with open(os.path.join(self.queue, request["id"] + ".response.json"), "w") as handle:
                        json.dump(answer, handle)

    def run_verify(self, user=USER, kind="Task", guard=lambda: True):
        result = tc.verify(user, WS, kind, TASK, guard)
        self.assertEqual(os.listdir(self.queue), [])
        return result

    def test_correct_reports_live_state(self):
        self.assertEqual(self.run_verify(), "Verified on screen: Task TASK-0001 is Open with High priority.")
        self.assertEqual(set(self.seen[0]), {"id", "employee", "workspace", "kind", "name", "created_ms"})
        self.assertEqual(len(self.seen[0]["id"]), 32)
        self.assertEqual(tc.records.load.call_count, 2)

    def test_wrong_actor(self):
        frappe.session.user = "other@test.invalid"
        self.assertEqual(self.run_verify(), tc.FAIL)
        frappe.session.user = "Administrator"
        self.assertEqual(self.run_verify(user="Administrator"), tc.FAIL)
        frappe.session.user = USER
        frappe.get_roles.return_value = ["System Manager"]
        self.assertEqual(self.run_verify(), tc.FAIL)
        frappe.get_roles.return_value = ["Employee"]
        frappe.local.request = object()
        self.assertEqual(self.run_verify(), tc.FAIL)
        self.assertEqual(self.seen, [])

    def test_expired(self):
        self.reply = None
        self.assertEqual(self.run_verify(), tc.FAIL)
        self.assertGreaterEqual(self.clock.now, tc.WAIT)
        self.assertTrue(self.seen)

    def test_disabled(self):
        for change in (lambda: self.config.update(enabled=False),
                       lambda: self.config["bindings"][0].update(computer=False),
                       lambda: self.config["bindings"].append(dict(self.config["bindings"][0]))):
            self.tearDown()
            self.setUp()
            change()
            self.assertEqual(self.run_verify(), tc.FAIL)
        self.tearDown()
        self.setUp()
        tc.api.workspaces.return_value = [Row(name=WS, enabled=1, allow_records=1, allow_browser=0)]
        self.assertEqual(self.run_verify(), tc.FAIL)
        self.tearDown()
        self.setUp()
        self.assertEqual(self.run_verify(kind="Project"), tc.FAIL)
        self.assertEqual(self.run_verify(guard=lambda: False), tc.FAIL)
        self.assertEqual(self.seen, [])

    def test_mismatched_state(self):
        for reply in ({"status": "Completed"}, {"priority": "Low"}, {"name": "TASK-0002"}, {"id": "0" * 32},
                      {"employee": "other@test.invalid"}, {"ok": False}, {"output": "rm -rf /"}):
            self.tearDown()
            self.setUp()
            self.reply = reply
            result = self.run_verify()
            self.assertEqual(result, tc.FAIL)
            self.assertNotIn("rm -rf", result)

    def test_live_change_or_revoke_after_reply(self):
        calls = []

        def load(row, kind, name):
            calls.append(1)
            if len(calls) == 2:
                return Doc(priority="High", status="Completed")
            return self.doc
        tc.records.load.side_effect = load
        self.assertEqual(self.run_verify(), tc.FAIL)
        self.tearDown()
        self.setUp()
        guards = iter((True, False))
        self.assertEqual(self.run_verify(guard=lambda: next(guards)), tc.FAIL)


if __name__ == "__main__":
    unittest.main()
