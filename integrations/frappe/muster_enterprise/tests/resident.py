# Spec: MUS-SPEC-03-1171A
"""Isolated employee, worker and revocation workflows for private resident agents."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from threading import RLock
from unittest.mock import MagicMock
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
from muster_enterprise import always_on as resident


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


class ResidentCase(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 28, 9)
        self.site = Row(site_id="tenant", enabled=1, oauth_client="client", allow_agents=1, resident_limit=2)
        self.workspaces = {name: Row(name=name, resident_limit=2, allow_agent=1, daily_budget=100,
                                      order_skill=1, allow_orders=1, agent_profile="configured")
                           for name in ("east", "west")}
        self.db = {resident.AGENT: [], resident.TURN: [], "Muster Restriction": []}
        self.locks = {}
        self.enabled = True
        self.used = 0
        self.requests = []
        frappe.session.user = "employee"
        frappe.set_user.side_effect = lambda name: setattr(frappe.session, "user", name)
        frappe.utils.now_datetime.return_value = self.now
        frappe.utils.today.return_value = self.now.date()
        frappe.get_single.return_value = self.site
        frappe.db.get_value.side_effect = self.get
        frappe.db.set_value.side_effect = self.update
        frappe.get_all.side_effect = self.rows
        frappe.get_doc.side_effect = self.doc
        frappe.cache.lock.side_effect = lambda key, **kw: self.locks.setdefault(key, RLock())
        frappe.enqueue.reset_mock()
        api = resident.api = MagicMock()
        api.deny.side_effect = PermissionError
        api.agent_available.side_effect = lambda row: bool(row.allow_agent and self.site.allow_agents)
        api.access.side_effect = self.access
        api.settings.return_value = self.site
        api.workspaces.side_effect = lambda user: list(self.workspaces.values())
        api.can_read_orders.side_effect = lambda row: bool(row.allow_orders)
        api._visible_orders.return_value = [{"name": "PO-1"}]
        api.live_revisions.return_value = set()
        resident.agent = MagicMock()
        resident.agent.answer.side_effect = self.answer
        resident.agent.consumed_units.side_effect = lambda user, workspace: self.used + sum(
            row.units for row in self.db[resident.TURN] if row.owner == user and row.workspace == workspace)

    def answer(self, user, row, text, conversation=None):
        self.requests.append((frappe.session.user, user, text, conversation))
        return "PO-1 is awaiting delivery.", 20, {"orders_used": '["PO-1"]'}

    def access(self, workspace, visibility):
        self.assertEqual(visibility, "Resident")
        if workspace not in self.workspaces or not self.enabled:
            raise PermissionError
        return self.site, frappe.session.user, self.workspaces[workspace]

    def rows(self, dt, filters=None, pluck=None, limit_page_length=0, **kw):
        def matches(row):
            return all((row.get(k) <= v[1] if isinstance(v, list) and v[0] == "<=" else row.get(k) == v)
                       for k, v in (filters or {}).items())
        rows = [row for row in self.db[dt] if matches(row)]
        if kw.get("order_by", "").startswith("creation desc"):
            rows = rows[::-1]
        return [r[pluck] if pluck else Row(r) for r in rows[:limit_page_length or None]]

    def get(self, dt, filters, fields=None, **kw):
        if dt == "User":
            return self.enabled
        rows = self.rows(dt, {"name": filters} if isinstance(filters, str) else filters)
        if not rows:
            return None
        return rows[0][fields] if isinstance(fields, str) else rows[0]

    def update(self, dt, filters, values, **kw):
        for item in self.rows(dt, {"name": filters} if isinstance(filters, str) else filters):
            row = next(r for r in self.db[dt] if r.name == item.name)
            row.update(values)
            row.modified += timedelta(seconds=1)

    def doc(self, data, *args, **kw):
        if data == "OAuth Client":
            return Row(is_public_client=lambda: True, skip_authorization=0, user_has_allowed_role=lambda: True)
        doc = MagicMock()
        def insert(**kwargs):
            table = self.db[data["doctype"]]
            row = Row(data)
            row.update(name="id-" + str(len(table)), owner=frappe.session.user,
                       creation=self.now + timedelta(seconds=len(table)), modified=self.now)
            table.append(row)
            return row
        doc.insert.side_effect = insert
        return doc

    # Spec: MUS-SPEC-13-1212B
    def test_admin_schedule(self):
        frappe.session.user = "Administrator"
        with self.assertRaises(PermissionError):
            self.create()
        self.workspaces["east"].allow_admin_schedules = 1
        self.create()
        with self.assertRaises(PermissionError):
            self.create("west")
        frappe.session.user = "scheduler"
        resident.run("id-0")
        resident.run("id-0")
        self.assertEqual(len(self.db[resident.TURN]), 1)
        self.assertFalse(resident.agent.answer.call_args.args[1].order_skill)
        self.assertEqual(frappe.session.user, "scheduler")
        self.workspaces["east"].allow_admin_schedules = 0
        frappe.utils.now_datetime.return_value = self.now + timedelta(hours=3)
        resident.run("id-0")
        self.assertTrue(self.db[resident.AGENT][0].paused)
        self.assertEqual(len(self.db[resident.TURN]), 1)

    def create(self, workspace="east"):
        return resident.create(workspace, "Mira", "panda", "Check purchase orders", "2")

    # Spec: MUS-SPEC-13-1346J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1346j)
    def test_provider_outage_backs_off_and_a_budget_pause_is_logged(self):
        cache = {}
        frappe.cache.get_value.side_effect = lambda key, **kw: cache.get(key)
        frappe.cache.set_value.side_effect = lambda key, value, **kw: cache.__setitem__(key, value)
        frappe.cache.delete_value.side_effect = lambda key: cache.pop(key, None)
        frappe.log_error.reset_mock()
        self.create()
        frappe.session.user = "scheduler"
        resident.agent.answer.side_effect = ValueError("Your organisation's model could not answer.")
        delays = []
        for _ in range(12):  # an outage longer than every bounded step
            job = self.db[resident.AGENT][0]
            frappe.utils.now_datetime.return_value = job.next_check
            resident.run("id-0")
            delays.append(int((job.next_check - frappe.utils.now_datetime.return_value).total_seconds()))
        self.assertEqual(delays[:5], [300, 600, 1200, 2400, 4800])
        self.assertEqual(max(delays), resident.BACKOFF_MAX)
        self.assertEqual(resident.agent.answer.call_count, 12, "one attempt per due time, never a hot loop")
        self.assertFalse(self.db[resident.AGENT][0].paused, "an outage defers; it does not pause")
        frappe.log_error.assert_called_once()
        self.assertTrue(frappe.log_error.call_args.kwargs.get("defer_insert"))
        self.assertNotIn("purchase orders", frappe.log_error.call_args.kwargs["message"].lower())
        # Recovery clears the backoff; a spent budget afterwards still pauses (unchanged) and now says so.
        resident.agent.answer.side_effect = self.answer
        frappe.utils.now_datetime.return_value = self.db[resident.AGENT][0].next_check
        resident.run("id-0")
        self.assertNotIn(resident.BACKOFF + "id-0", cache)
        self.used = 95
        frappe.utils.now_datetime.return_value = self.db[resident.AGENT][0].next_check
        resident.run("id-0")
        self.assertTrue(self.db[resident.AGENT][0].paused)
        self.assertEqual(frappe.log_error.call_count, 2)
        self.assertIn("paused", frappe.log_error.call_args.kwargs["message"])

    # Spec: MUS-SPEC-13-1112C
    def test_site_and_employee_limits_serialize_creation_and_keep_paused_slots(self):
        self.workspaces["east"].resident_limit = 1
        def attempt(_):
            try:
                self.create()
                return True
            except PermissionError:
                return False
        with ThreadPoolExecutor(max_workers=4) as executor:
            self.assertEqual(sum(executor.map(attempt, range(4))), 1)
        resident.change("east", "id-0", "pause")
        self.assertFalse(attempt(None))
        self.assertEqual(self.create("west")["remaining"], 0)
        with self.assertRaises(PermissionError):
            self.create("west")
        resident.change("east", "id-0", "delete")
        self.assertEqual(len(self.create("west")["agents"]), 2)

    # Spec: MUS-SPEC-13-1112C
    def test_inherited_zero_and_lowered_limits_and_input_bounds(self):
        rule = Row(employee="employee", workspace="east", resident_limit=-1)
        self.db["Muster Restriction"].append(rule)
        self.assertEqual(self.create()["limit"], 2)
        rule.resident_limit = 1
        with self.assertRaises(PermissionError):
            self.create()
        rule.resident_limit = 0
        with self.assertRaises(PermissionError):
            resident.send("east", "id-0", "orders", "one")
        rule.resident_limit = -1
        for interval in ["0", "169", "-1", "1.5"]:
            with self.assertRaises(PermissionError):
                resident.create("east", "Mira", "panda", "Read orders", interval)
        self.site.resident_limit = 0
        with self.assertRaises(PermissionError):
            self.create()

    # Spec: MUS-SPEC-13-1112C
    def test_turns_are_private_idempotent_scoped_and_rechecked(self):
        self.create()
        call = lambda: resident.send("east", "id-0", "Which orders?", "nonce")
        self.assertEqual(len(call()["rows"]), 2)
        self.assertEqual(len(call()["rows"]), 2)
        self.assertEqual(len(self.requests), 1)
        self.assertIsNone(self.requests[0][-1])
        with self.assertRaises(PermissionError):
            resident.send("east", "id-0", "Different", "nonce")
        with self.assertRaises(PermissionError):
            resident.turns("west", "id-0")
        frappe.session.user = "other"
        with self.assertRaises(PermissionError):
            resident.turns("east", "id-0")
        frappe.session.user = "employee"
        self.workspaces["east"].allow_orders = 0
        self.assertNotIn("PO-1", str(resident.turns("east", "id-0")))
        self.workspaces["east"].allow_orders = 1
        self.used = 80
        with self.assertRaises(PermissionError):
            resident.send("east", "id-0", "Any more?", "second")
        resident.change("east", "id-0", "delete")
        self.assertEqual(resident.agent.consumed_units("employee", "east"), 100)
        self.assertNotIn("Which orders?", str(self.db[resident.TURN]))

    # Spec: MUS-SPEC-13-1112C
    def test_private_scheduler_runs_once_as_employee_and_denies_revoked_results(self):
        self.create()
        frappe.session.user = "scheduler"
        resident.dispatch()
        self.assertEqual(frappe.enqueue.call_count, 1)
        self.assertNotIn("Check purchase orders", str(frappe.enqueue.call_args))
        resident.run("id-0")
        resident.run("id-0")
        self.assertEqual(frappe.session.user, "scheduler")
        self.assertEqual(len(self.db[resident.TURN]), 1)
        self.assertEqual(self.db[resident.TURN][0].owner, "employee")
        self.assertEqual(self.db[resident.AGENT][0].next_check, self.now + timedelta(hours=2))
        frappe.utils.now_datetime.return_value = self.now + timedelta(hours=3)
        def revoke(*args, **kw):
            answer = self.answer(*args, **kw)
            self.enabled = False
            return answer
        resident.agent.answer.side_effect = revoke
        resident.run("id-0")
        self.assertEqual(len(self.db[resident.TURN]), 1)
        self.assertEqual(frappe.session.user, "scheduler")


if __name__ == "__main__":
    unittest.main()
