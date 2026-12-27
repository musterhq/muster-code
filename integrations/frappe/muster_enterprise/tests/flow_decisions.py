"""Spec: 12.Enterprise-team. Private flow proposal and decision receipts; all data synthetic."""
import json
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = Mock()
utils = sys.modules["frappe.utils"] = Mock()
frappe.utils = utils
frappe.PermissionError = PermissionError
frappe.ValidationError = ValueError
from muster_enterprise import flow_decisions as flow

ROOT = Path(__file__).resolve().parents[1] / "muster_enterprise/muster_enterprise/doctype/muster_flow_request"
RID = "4f8f2a54-5d0b-4d8e-9f3e-2b1c6a7d8e90"
CLOCK = [datetime(2026, 12, 27, 9, 0)]
rows = {}
locks = []


class Doc(dict):
    def insert(self, **kwargs):
        assert kwargs.get("ignore_permissions")
        if any(r["request_key"] == self["request_key"] for r in rows.values()):
            raise RuntimeError("duplicate")
        self["name"] = f"r{len(rows)}"
        rows[self["name"]] = dict(self)
        return self


def get_value(doctype, filters, fields, as_dict=False, for_update=False):
    if for_update:
        locks.append(filters)
    for row in rows.values():
        if all(row.get(k) == v for k, v in filters.items()):
            return SimpleNamespace(**{f: row.get(f) for f in fields})
    return None


def get_all(doctype, filters, fields, order_by=None):
    return [{f: r.get(f) for f in fields} for r in rows.values() if all(r.get(k) == v for k, v in filters.items())]


def reset(user="ana@example.test"):
    frappe.reset_mock(side_effect=True)
    rows.clear()
    locks.clear()
    CLOCK[0] = datetime(2026, 12, 27, 9, 0)
    frappe.session = SimpleNamespace(user=user)
    frappe.local = SimpleNamespace(site="site-a.test")
    frappe.throw.side_effect = lambda msg, exc=ValueError, **kw: (_ for _ in ()).throw(exc(msg))
    frappe.get_doc.side_effect = lambda data: Doc(data)
    frappe.db.get_value.side_effect = get_value
    frappe.db.set_value.side_effect = lambda dt, name, values, **kw: rows[name].update(values)
    frappe.get_all.side_effect = get_all
    utils.now_datetime.side_effect = lambda: CLOCK[0]
    utils.get_datetime.side_effect = lambda value: value


class FlowDecisionTest(unittest.TestCase):
    def setUp(self):
        reset()
        self.calls = []
        self.execute = lambda tool, args: self.calls.append((tool, args)) or {"ok": len(self.calls)}

    def propose(self, args=None, rid=RID, user="ana@example.test", workspace="WS-1"):
        return flow.propose(user, workspace, "send_mail", args or {"to": "x@example.test"}, rid)

    def test_doctype_is_private_with_unique_key(self):
        spec = json.loads((ROOT / "muster_flow_request.json").read_text())
        self.assertEqual(spec["permissions"], [])
        self.assertEqual(spec["name"], "Muster Flow Request")
        field = {f["fieldname"]: f for f in spec["fields"]}
        self.assertEqual(field["request_key"].get("unique"), 1)

    def test_propose_is_idempotent_and_rejects_changed_arguments(self):
        self.assertEqual(self.propose(), {"status": "pending", "request_id": RID})
        self.assertEqual(self.propose(), {"status": "pending", "request_id": RID})
        self.assertEqual(len(rows), 1)
        with self.assertRaises(ValueError):
            self.propose({"to": "other@example.test"})
        self.assertEqual(len(rows), 1)

    def test_key_is_distinct_per_employee_site_workspace_and_request(self):
        self.propose()
        self.propose(workspace="WS-2")
        frappe.local.site = "site-b.test"
        self.propose()
        frappe.session.user = "ben@example.test"
        self.propose(user="ben@example.test")
        self.assertEqual(len({r["request_key"] for r in rows.values()}), 4)
        self.assertNotIn(RID, "".join(r["request_key"] for r in rows.values()))

    def test_identity_guards(self):
        for user, session in (("ben@example.test", "ana@example.test"), ("Guest", "Guest"),
                              ("Administrator", "Administrator")):
            reset(session)
            for call in (lambda: self.propose(user=user), lambda: flow.list_pending(user, "WS-1"),
                         lambda: flow.decide(user, "WS-1", RID, True, self.execute)):
                with self.assertRaises(PermissionError):
                    call()
        reset()
        with self.assertRaises(ValueError):
            self.propose(rid="not-a-uuid")

    def test_list_pending_is_owner_scoped_and_hides_expired(self):
        self.propose()
        frappe.session.user = "ben@example.test"
        self.propose(user="ben@example.test", rid="0d7c9a1e-1111-4222-8333-944455556666")
        frappe.session.user = "ana@example.test"
        pending = flow.list_pending("ana@example.test", "WS-1")
        self.assertEqual([(p["request_id"], p["tool"], p["arguments"]) for p in pending],
                         [(RID, "send_mail", {"to": "x@example.test"})])
        self.assertIn("created", pending[0])
        CLOCK[0] += timedelta(minutes=16)
        self.assertEqual(flow.list_pending("ana@example.test", "WS-1"), [])

    def test_approve_executes_once_and_returns_receipt(self):
        self.propose()
        first = flow.decide("ana@example.test", "WS-1", RID, True, self.execute)
        second = flow.decide("ana@example.test", "WS-1", RID, True, self.execute)
        self.assertEqual(first, {"status": "applied", "result": {"ok": 1}})
        self.assertEqual(second, first)
        self.assertEqual(self.calls, [("send_mail", {"to": "x@example.test"})])
        self.assertTrue(locks and all(l["employee"] == "ana@example.test" for l in locks))
        self.assertEqual(self.propose(), first)

    def test_deny_expire_and_strict_bool(self):
        self.propose()
        with self.assertRaises(ValueError):
            flow.decide("ana@example.test", "WS-1", RID, "yes", self.execute)
        self.assertEqual(flow.decide("ana@example.test", "WS-1", RID, False, self.execute), {"status": "denied"})
        self.assertEqual(flow.decide("ana@example.test", "WS-1", RID, True, self.execute), {"status": "denied"})
        other = "0d7c9a1e-1111-4222-8333-944455556666"
        self.propose(rid=other)
        CLOCK[0] += timedelta(minutes=15, seconds=1)
        self.assertEqual(flow.decide("ana@example.test", "WS-1", other, True, self.execute), {"status": "expired"})
        self.assertEqual(self.calls, [])

    def test_other_employee_cannot_decide(self):
        self.propose()
        rows_before = {k: dict(v) for k, v in rows.items()}
        reset("ben@example.test")
        rows.update({k: dict(v) for k, v in rows_before.items()})
        with self.assertRaises(ValueError):
            flow.decide("ben@example.test", "WS-1", RID, True, self.execute)
        self.assertEqual(self.calls, [])
        self.assertEqual(rows, rows_before)

    def test_arguments_are_not_logged(self):
        self.propose({"secret": "s3cr3t"})
        flow.decide("ana@example.test", "WS-1", RID, True, self.execute)
        logged = repr(frappe.logger.mock_calls) + repr(frappe.log_error.mock_calls)
        self.assertNotIn("s3cr3t", logged)


if __name__ == "__main__":
    unittest.main()
