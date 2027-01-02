"""Offline workflow tests for ``project_delegation``: real routing, leases, reviews and guards on an
in-memory store standing in for the two DocTypes. Nothing here dispatches or contacts a site."""
import datetime
import importlib
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.ValidationError = ValueError
frappe.DuplicateEntryError = type("DuplicateEntryError", (Exception,), {})
frappe.DoesNotExistError = type("DoesNotExistError", (Exception,), {})
from muster_enterprise import api, project_delegation as flow, project_room

WORK, EVENT = flow.WORK, flow.EVENT
START = datetime.datetime(2026, 12, 27, 9, 0, 0)


def member(ident, role, manager="", enabled=True):
    return dict(id=ident, name=ident.title(), role=role, manager=manager, enabled=enabled)


def matches(row, filters):
    for key, expected in filters.items():
        value = row.get(key)
        if isinstance(expected, list):
            operator, operand = expected
            if operator == "in" and value not in operand:
                return False
            if operator == "not in" and value in operand:
                return False
            if operator == "!=" and value == operand:
                return False
        elif value != expected:
            return False
    return True


class Store:
    def __init__(self):
        self.tables = {WORK: {}, EVENT: {}}

    def insert(self, values):
        doctype = values["doctype"]
        table = self.tables[doctype]
        name = values["work_key"] if doctype == WORK else values["event_key"]
        active = values.get("active_key")
        if name in table or (active and any(r.get("active_key") == active for r in table.values())):
            raise frappe.DuplicateEntryError(name)
        table[name] = dict(values, name=name)

    def get_value(self, doctype, filters, fields=None, as_dict=False, for_update=False):
        if doctype == "User":
            return 1
        filters = filters if isinstance(filters, dict) else {"name": filters}
        found = [r for r in self.tables[doctype].values() if matches(r, filters)]
        if not found:
            return None
        row = found[0]
        if isinstance(fields, str):
            return row.get(fields)
        picked = {field: row.get(field) for field in fields}
        return picked if as_dict else tuple(picked.values())

    def set_value(self, doctype, name, values):
        self.tables[doctype][name].update(values)

    def get_all(self, doctype, filters=None, fields=None, pluck=None, **kw):
        found = [r for r in self.tables[doctype].values() if matches(r, filters or {})]
        if str(kw.get("order_by", "")).startswith("creation desc"):
            found = found[::-1]  # rows are kept in insertion (creation) order
        if kw.get("limit_page_length"):
            found = found[:kw["limit_page_length"]]
        if pluck:
            return [r[pluck] for r in found]
        return [{field: r.get(field) for field in fields} for r in found]

    def work(self, name):
        return self.tables[WORK][name]

    def events(self, work=None):
        return [e for e in self.tables[EVENT].values() if work is None or e["work"] == work]


class Delegation(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        self.store, self.clock, self.used = Store(), START, 0
        frappe.local.request = None
        frappe.session.user = "buyer@example.com"
        self.team = [member("asha", "Lead"), member("ravi", "Dev", "asha"), member("meera", "Dev", "asha"),
                     member("kiran", "QA", "asha"), member("dev2", "Dev", "ravi"), member("off", "Dev", "asha", False)]
        self.settings = {"enabled": True, "max_depth": 3, "max_fanout": 6, "lease_seconds": 600,
                         "role_tools": {"Lead": ["delegate", "review"], "Dev": ["delegate", "records", "search"],
                                        "QA": ["review", "records"]}}
        frappe.conf = {flow.CONFIG: self.settings, "muster_project_teams": {"north": {"members": self.team}}}
        from muster_enterprise import team_config
        unconfigured = patch.object(team_config, "members", return_value=None)
        unconfigured.start()
        self.addCleanup(unconfigured.stop)
        frappe.db.get_value.side_effect = self.store.get_value
        frappe.db.set_value.side_effect = self.store.set_value
        frappe.get_all.side_effect = self.store.get_all
        frappe.get_doc.side_effect = self.doc
        frappe.get_single.side_effect = lambda name: Row(enabled=1, allow_agents=1, oauth_client="oc")
        frappe.has_permission.side_effect = lambda *a, **kw: self.permitted
        frappe.utils.now_datetime.side_effect = lambda: self.clock
        frappe.utils.get_datetime.side_effect = lambda value: value
        self.permitted, self.task_project = True, {"T1": "P1", "T2": "P1", "T9": "P2"}
        self.oauth = MagicMock()
        self.oauth.user_has_allowed_role.return_value = True
        self.row = Row(name="north", enabled=1, allow_projects=1, erp_project="P1", daily_budget=100,
                       chat_access="workspace", read_only=0)
        flow.api = MagicMock(workspaces=lambda user: [self.row], agent_available=lambda row: True)
        flow.records = MagicMock(KINDS=("Task", "Issue"), allowed=lambda row: ["Task"], get=lambda *a: True)
        flow.projects = MagicMock(assigned=lambda row: {"name": "P1"})
        flow.agent = MagicMock(consumed_units=lambda user, workspace: self.used)
        project_room.api = MagicMock(AVATARS=api.AVATARS)

    def doc(self, data, name=None):
        if data == "OAuth Client":
            return self.oauth
        if data == "Task":
            if name not in self.task_project:
                raise frappe.DoesNotExistError(name)
            return Row(name=name, project=self.task_project[name])
        record = MagicMock()
        record.insert.side_effect = lambda **kw: self.store.insert(data)
        return record

    def tick(self, seconds):
        self.clock += datetime.timedelta(seconds=seconds)

    def root(self, body="Fix the pump", task="T1"):
        return flow.open_root("north", task, body)

    def leased_root(self):
        root = self.root()
        return flow.claim(root["name"], "asha")

    def child(self, parent, body, depends_on=None, tools=None, holder="asha"):
        lease = int(self.store.work(parent)["lease_no"])
        return flow.delegate(parent, holder, lease, body, depends_on, tools)

    def kinds(self, work):
        return [e["kind"] for e in sorted(self.store.events(work), key=lambda e: e["seq"])]

    def test_untagged_root_goes_to_lead_and_tag_to_allowed_member(self):
        lead = self.root()
        self.assertEqual((lead["assignee"], lead["manager"], lead["recipient"]), ("asha", "asha", "asha"))
        self.assertEqual(self.store.work(lead["name"])["body"], "Fix the pump")
        tagged = self.root("@kiran Check the seals", task="T2")
        self.assertEqual((tagged["assignee"], tagged["role"], tagged["manager"]), ("kiran", "QA", "asha"))
        self.assertEqual(self.store.work(tagged["name"])["body"], "Check the seals")
        for body in ("@off Try this", "@ghost Try this"):
            with self.assertRaises(PermissionError):
                flow.open_root("north", "T1", body)

    def test_child_tag_must_be_in_delegators_line(self):
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        with self.assertRaises(PermissionError):
            self.child(child["name"], "@meera Help", holder="ravi")
        grandchild = self.child(child["name"], "@dev2 Help", holder="ravi")
        self.assertEqual((grandchild["manager"], grandchild["assignee"], grandchild["depth"]), ("ravi", "dev2", "2"))
        with self.assertRaises(ValueError):
            self.child(root["name"], "Do it yourself")

    def test_one_active_root_per_task_is_idempotent(self):
        first, second = self.root(), self.root("@kiran Different text")
        self.assertEqual(first["name"], second["name"])
        self.assertEqual(len(self.store.tables[WORK]), 1)
        self.assertEqual(self.kinds(first["name"]), ["opened"])
        frappe.session.user = "other@example.com"
        with self.assertRaises(PermissionError):
            self.root()

    def test_parallel_independent_claims_and_dependency_gate(self):
        root = self.leased_root()
        part_a = self.child(root["name"], "@ravi Part A")
        part_b = self.child(root["name"], "@meera Part B")
        part_c = self.child(root["name"], "@kiran Verify both", depends_on=[part_a["name"], part_b["name"]])
        self.assertEqual(part_c["parent_work"], root["name"])
        self.assertEqual(part_c["root"], root["name"])
        claims = [flow.claim(part_a["name"], "ravi"), flow.claim(part_b["name"], "meera")]
        self.assertEqual([c["state"] for c in claims], ["claimed", "claimed"])
        with self.assertRaises(PermissionError):
            flow.claim(part_c["name"], "kiran")
        for work, owner, reviewer in ((part_a, "ravi", "kiran"), (part_b, "meera", "kiran")):
            flow.complete(work["name"], owner, 1, "Done")
            flow.review(work["name"], reviewer, "approve")
        self.assertEqual(flow.claim(part_c["name"], "kiran")["state"], "claimed")

    def test_ineligible_dependencies_rejected(self):
        root = self.leased_root()
        other = flow.claim(self.root("Other task", task="T2")["name"], "asha")
        foreign = self.child(other["name"], "@ravi Elsewhere")
        for dependency in ([foreign["name"]], ["missing"], [""]):
            with self.assertRaises(ValueError):
                self.child(root["name"], "@meera Part", depends_on=dependency)
        cancelled = self.child(root["name"], "@ravi Dropped")
        flow.cancel(cancelled["name"], "asha")
        with self.assertRaises(ValueError):
            self.child(root["name"], "@meera Part", depends_on=[cancelled["name"]])

    def test_depth_and_fanout_are_bounded(self):
        self.settings.update(max_depth=2, max_fanout=2)
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        grandchild = flow.claim(self.child(child["name"], "@dev2 Part A1", holder="ravi")["name"], "dev2")
        with self.assertRaisesRegex(PermissionError, "deep"):
            self.child(grandchild["name"], "Back to the lead", holder="dev2")
        self.child(root["name"], "@meera Part B")
        with self.assertRaisesRegex(PermissionError, "many"):
            self.child(root["name"], "@kiran Part C")
        self.settings["max_depth"] = 99
        with self.assertRaises(ValueError):
            self.root(task="T2")

    def test_repeated_delegation_is_idempotent(self):
        root = self.leased_root()
        first, again = self.child(root["name"], "@ravi Part A"), self.child(root["name"], "@ravi Part A")
        self.assertEqual(first["name"], again["name"])
        self.assertEqual(self.kinds(root["name"]), ["opened", "claimed", "delegated"])

    def test_lease_expiry_and_stale_worker_rejected(self):
        root = self.leased_root()
        self.assertEqual(root["lease_no"], "1")
        with self.assertRaises(PermissionError):
            flow.claim(root["name"], "asha")
        self.tick(300)
        flow.heartbeat(root["name"], "asha", 1)
        self.tick(599)
        flow.heartbeat(root["name"], "asha", 1)
        self.tick(601)
        with self.assertRaises(PermissionError):
            flow.heartbeat(root["name"], "asha", 1)
        renewed = flow.claim(root["name"], "asha")
        self.assertEqual(renewed["lease_no"], "2")
        for call in (lambda: flow.complete(root["name"], "asha", 1, "Late result"),
                     lambda: flow.use_tool(root["name"], "asha", 1, "review"),
                     lambda: flow.delegate(root["name"], "asha", 1, "@ravi Late")):
            with self.assertRaises(PermissionError):
                call()
        self.assertEqual(flow.complete(root["name"], "asha", 2, "Fixed")["state"], "review")

    def test_pause_revokes_lease_and_resume_reopens(self):
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        with self.assertRaises(PermissionError):
            flow.pause(child["name"], "ravi")
        paused = flow.pause(child["name"], "asha")
        self.assertEqual((paused["state"], paused["lease_no"]), ("paused", "2"))
        self.assertEqual(flow.pause(child["name"], "asha")["lease_no"], "2")
        with self.assertRaises(PermissionError):
            flow.heartbeat(child["name"], "ravi", 1)
        with self.assertRaises(PermissionError):
            flow.claim(child["name"], "ravi")
        self.assertEqual(flow.resume(child["name"], "asha")["state"], "open")
        self.assertEqual(flow.claim(child["name"], "ravi")["lease_no"], "3")
        flow.pause(root["name"], "asha")
        with self.assertRaisesRegex(PermissionError, "paused"):
            flow.heartbeat(child["name"], "ravi", 3)

    def test_cancel_cascades_and_frees_root(self):
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        grandchild = self.child(child["name"], "@dev2 Part A1", holder="ravi")
        cancelled = flow.cancel(root["name"], "asha")
        self.assertEqual(cancelled["state"], "cancelled")
        for name in (root["name"], child["name"], grandchild["name"]):
            work = self.store.work(name)
            self.assertEqual((work["state"], work["active_key"], work["lease_holder"]), ("cancelled", None, ""))
            self.assertEqual(self.kinds(name)[-1], "cancelled")
        with self.assertRaises(PermissionError):
            flow.heartbeat(child["name"], "ravi", 1)
        before = len(self.kinds(root["name"]))
        flow.cancel(root["name"], "asha")
        self.assertEqual(len(self.kinds(root["name"])), before)
        self.tick(1)
        self.assertNotEqual(self.root()["name"], root["name"])

    def test_completion_is_idempotent_and_waits_for_children(self):
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        with self.assertRaisesRegex(PermissionError, "Delegated parts"):
            flow.complete(root["name"], "asha", 1, "Too early")
        first = flow.complete(child["name"], "ravi", 1, "Seal replaced")
        again = flow.complete(child["name"], "ravi", 1, "Seal replaced")
        self.assertEqual(first, again)
        self.assertEqual(self.kinds(child["name"]).count("completed"), 1)
        with self.assertRaises(PermissionError):
            flow.complete(child["name"], "ravi", 1, "Different result")
        self.assertEqual(self.store.work(child["name"])["author"], "ravi")

    def test_tools_limited_by_role_and_assignment(self):
        root = self.leased_root()
        with self.assertRaisesRegex(PermissionError, "tools"):
            self.child(root["name"], "@ravi Part A", tools=["review"])
        child = flow.claim(self.child(root["name"], "@ravi Part A", tools=["records"])["name"], "ravi")
        flow.use_tool(child["name"], "ravi", 1, "records")
        for tool in ("search", "delegate", "shell"):
            with self.assertRaisesRegex(PermissionError, "tool"):
                flow.use_tool(child["name"], "ravi", 1, tool)
        with self.assertRaisesRegex(PermissionError, "delegate"):
            self.child(child["name"], "@dev2 Help", holder="ravi")
        self.assertEqual(self.kinds(child["name"]).count("tool"), 1)
        with self.assertRaisesRegex(PermissionError, "review"):
            flow.complete(child["name"], "ravi", 1, "Done") and flow.review(child["name"], "meera", "approve")

    def test_review_rules_changes_and_hand_back(self):
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        flow.complete(child["name"], "ravi", 1, "First pass")
        with self.assertRaisesRegex(PermissionError, "author"):
            flow.review(child["name"], "ravi", "approve")
        with self.assertRaises(ValueError):
            flow.review(child["name"], "kiran", "changes", "")
        with self.assertRaises(ValueError):
            flow.review(child["name"], "kiran", "maybe")
        returned = flow.review(child["name"], "kiran", "changes", "Add a photo")
        self.assertEqual((returned["state"], returned["assignee"], returned["verifier"]),
                         ("changes_requested", "ravi", "kiran"))
        with self.assertRaises(PermissionError):
            flow.hand_back(child["name"], "ravi")
        again = flow.claim(child["name"], "ravi")
        self.assertEqual(again["lease_no"], "2")
        flow.complete(child["name"], "ravi", 2, "Second pass with photo")
        self.assertEqual(flow.review(child["name"], "kiran", "approve")["state"], "done")
        with self.assertRaises(PermissionError):
            flow.hand_back(child["name"], "kiran")
        handed = flow.hand_back(child["name"], "ravi")
        self.assertEqual(handed["state"], "handed_back")
        self.assertEqual(flow.hand_back(child["name"], "ravi"), handed)
        events = sorted(self.store.events(child["name"]), key=lambda e: e["seq"])
        self.assertEqual([e["kind"] for e in events], ["delegated", "claimed", "completed", "changes_requested",
                                                       "claimed", "completed", "approved", "handed_back"])
        self.assertEqual((events[-1]["actor"], events[-1]["recipient"]), ("ravi", "asha"))
        self.assertEqual((events[3]["actor"], events[3]["recipient"]), ("kiran", "ravi"))
        flow.complete(root["name"], "asha", 1, "Pump fixed")
        with self.assertRaisesRegex(PermissionError, "author"):
            flow.review(root["name"], "asha", "approve")
        flow.review(root["name"], "kiran", "approve")
        flow.hand_back(root["name"], "asha")
        self.assertIsNone(self.store.work(root["name"])["active_key"])
        self.tick(1)
        self.assertNotEqual(self.root()["name"], root["name"])

    def test_event_identity_is_unique_and_sequential(self):
        root = self.leased_root()
        self.child(root["name"], "@ravi Part A")
        events = self.store.events(root["name"])
        self.assertEqual([e["seq"] for e in events], [1, 2, 3])
        self.assertEqual(len({e["event_key"] for e in self.store.events()}), len(self.store.events()))
        self.assertEqual(self.store.work(root["name"])["events"], 3)
        self.assertTrue(all(len(e["event_key"]) == 64 for e in self.store.events()))

    # Spec: MUS-SPEC-13-1212A
    def test_admin_native_assignment(self):
        frappe.session.user = "Administrator"
        vars(self.row).update(erp_project=None, muster_project="native", team_configured=1,
                        team_assignments=1, team_background=1, allow_admin_delegation=0)
        self.store.tables["Muster Workspace"] = {"north": vars(self.row)}
        with self.assertRaises(PermissionError):
            flow._open("Administrator", "north", "T1", "Review", project="native")
        self.row.allow_admin_delegation = 1
        root = flow._open("Administrator", "north", "T1", "Review", project="native")
        claim = flow.claim(root["name"], "asha")
        with self.assertRaises(PermissionError):
            flow.use_tool(root["name"], "asha", claim["lease_no"], "delegate")
        self.row.allow_admin_delegation = 0
        with self.assertRaises(PermissionError):
            flow.complete(root["name"], "asha", claim["lease_no"], "Report")

    def test_boundary_refuses_web_guest_admin_and_disabled_site(self):
        frappe.local.request = object()
        with self.assertRaises(PermissionError):
            self.root()
        frappe.local.request = None
        for user in ("Guest", "Administrator", "", None):
            frappe.session.user = user
            with self.assertRaises(PermissionError):
                self.root()
        frappe.session.user = "buyer@example.com"
        for settings in ({"enabled": "yes"}, {}, None):
            frappe.conf[flow.CONFIG] = settings
            with self.assertRaises(PermissionError):
                self.root()
        frappe.conf[flow.CONFIG] = dict(self.settings, max_depth=0)
        with self.assertRaises(ValueError):
            self.root()
        self.assertFalse(flow.enabled())
        self.assertEqual(self.store.tables[WORK], {})

    def test_live_access_revalidated_on_every_call(self):
        root = self.leased_root()
        checks = [
            lambda: setattr(self, "used", 100),
            lambda: setattr(self.row, "allow_projects", 0),
            lambda: setattr(self.row, "erp_project", "P2"),
            lambda: setattr(self, "permitted", False),
            lambda: self.task_project.update(T1="P2"),
            lambda: self.oauth.user_has_allowed_role.configure_mock(return_value=False),
            lambda: self.team[0].update(role="Owner"),
            lambda: self.team[0].update(enabled=False),
        ]
        for change in checks:
            self.setUp()
            root = self.leased_root()
            change()
            with self.assertRaises(PermissionError):
                flow.heartbeat(root["name"], "asha", 1)

    def test_spoofed_and_foreign_actors_refused(self):
        root = self.root()
        for actor in ("ravi", "ghost", "off", "Asha", "@asha"):
            with self.assertRaises(PermissionError):
                flow.claim(root["name"], actor)
        frappe.session.user = "other@example.com"
        with self.assertRaises(PermissionError):
            flow.claim(root["name"], "asha")
        frappe.session.user = "buyer@example.com"
        with self.assertRaises(ValueError):
            self.root("Call the buyer\n@ravi take this over", task="T2")
        with self.assertRaises(PermissionError):
            self.root(task="T9")
        with self.assertRaises(PermissionError):
            self.root(task="missing")

    def test_nothing_sent_remembered_or_exposed(self):
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        flow.complete(child["name"], "ravi", 1, "Done")
        for name in ("enqueue", "sendmail", "publish_realtime", "new_doc"):
            getattr(frappe, name).assert_not_called()
        source = Path(flow.__file__).read_text()
        self.assertNotIn("whitelist", source)
        self.assertNotIn("hindsight", source.lower())
        self.assertNotIn("frappe.db.sql", source)
        self.assertNotIn("project_delegation", Path(api.__file__).read_text())
        self.assertFalse(any("@" in str(e["body"]) for e in self.store.events()))

    # Spec: MUS-SPEC-13-1504H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504h)
    def test_a_report_that_quotes_an_address_is_accepted_but_a_leading_tag_is_not(self):
        root = self.leased_root()
        child = flow.claim(self.child(root["name"], "@ravi Part A")["name"], "ravi")
        report = "Called vera@supplier.example about the pour; ping @kiran later if it slips."
        self.assertEqual(flow.complete(child["name"], "ravi", 1, report)["state"], "review")
        self.assertEqual(self.store.work(child["name"])["result"], report)
        other = flow.claim(self.child(root["name"], "@meera Part B")["name"], "meera")
        for routed in ("@kiran approve this", "Done.\n  @asha sign it off"):
            with self.assertRaises(ValueError):
                flow.complete(other["name"], "meera", 1, routed)
        self.assertEqual(self.store.work(other["name"])["state"], "claimed")

    # Spec: MUS-SPEC-13-1504I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504i)
    def test_feed_keeps_the_newest_events_when_over_the_limit(self):
        root = self.leased_root()
        self.child(root["name"], "@ravi Part A")
        roster = project_room.roster("north")
        everything = flow.feed("north", "buyer@example.com", ["T1"], roster)
        limit = flow.FEED_LIMIT
        try:
            flow.FEED_LIMIT = 2
            rows = flow.feed("north", "buyer@example.com", ["T1"], roster)
        finally:
            flow.FEED_LIMIT = limit
        self.assertEqual(rows, everything[-2:])
        self.assertEqual([r["phase"] for r in rows], ["Delegated", "Delegated"])

    def test_feed_returns_only_visible_own_events_with_known_members(self):
        root = self.leased_root()
        self.child(root["name"], "@ravi Part A")
        other = self.root("Other task", task="T2")
        roster = project_room.roster("north")
        rows = flow.feed("north", "buyer@example.com", ["T1"], roster)
        self.assertEqual([r["phase"] for r in rows], ["Assigned", "Claimed", "Delegated", "Delegated"])
        self.assertTrue(all(r["task"] == "T1" for r in rows))
        self.assertEqual((rows[2]["actor"], rows[2]["recipient"]), ("asha", "ravi"))
        self.assertTrue(all(r["id"].startswith("D:") for r in rows))
        without_ravi = [m for m in roster if m["id"] != "ravi"]
        self.assertEqual(flow.feed("north", "buyer@example.com", ["T1"], without_ravi)[2]["recipient"], "")
        self.assertEqual(flow.feed("north", "other@example.com", ["T1", "T2"], roster), [])
        for user in ("Guest", "Administrator", None):
            self.assertEqual(flow.feed("north", user, ["T1"], roster), [])
        self.assertEqual(flow.feed("north", "buyer@example.com", [], roster), [])
        frappe.conf[flow.CONFIG] = {"enabled": False}
        self.assertEqual(flow.feed("north", "buyer@example.com", [other["task"]], roster), [])


class Controllers(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        document = MagicMock()
        document.Document = type("Document", (), {"__init__": lambda self, **kw: self.__dict__.update(kw)})
        sys.modules["frappe.model"] = MagicMock(document=document)
        sys.modules["frappe.model.document"] = document
        base = "muster_enterprise.muster_enterprise.doctype."
        cls.event = importlib.import_module(base + "muster_delegated_event.muster_delegated_event")
        cls.work = importlib.import_module(base + "muster_delegated_work.muster_delegated_work")

    def setUp(self):
        frappe.reset_mock()

        def throw(message, exc=ValueError):
            raise exc(message)
        frappe.throw.side_effect = throw
        frappe.db.get_value.side_effect = lambda *a, **kw: 1

    def event_doc(self, new=True, **values):
        doc = self.event.MusterDelegatedEvent(**dict(dict(event_key="a" * 64, seq=1), **values))
        doc.is_new = lambda: new
        return doc

    def test_events_are_append_only(self):
        self.event_doc().validate()
        with self.assertRaises(PermissionError):
            self.event_doc(new=False).validate()
        with self.assertRaises(PermissionError):
            self.event_doc().on_trash()
        for values in (dict(event_key=""), dict(seq=0), dict(event_key="a" * 65)):
            with self.assertRaises(ValueError):
                self.event_doc(**values).validate()

    def test_work_rejects_invalid_rows(self):
        good = dict(employee="buyer@example.com", work_key="b" * 64, state="open", active_key="k", depth=0, lease_no=0)
        self.work.MusterDelegatedWork(**good).validate()
        for change in (dict(employee="Administrator"), dict(work_key=""), dict(state="lost"),
                       dict(state="handed_back"), dict(state="cancelled"), dict(depth=-1), dict(lease_no=-1)):
            with self.assertRaises(ValueError):
                self.work.MusterDelegatedWork(**dict(good, **change)).validate()
        frappe.db.get_value.side_effect = lambda *a, **kw: 0
        with self.assertRaises(ValueError):
            self.work.MusterDelegatedWork(**good).validate()

    def test_doctype_definitions_are_private_and_keyed(self):
        root = Path(self.work.__file__).resolve().parents[1]
        work = json.loads((root / "muster_delegated_work" / "muster_delegated_work.json").read_text())
        event = json.loads((root / "muster_delegated_event" / "muster_delegated_event.json").read_text())
        self.assertEqual((work["autoname"], event["autoname"]), ("field:work_key", "field:event_key"))
        fields = {f["fieldname"]: f for f in work["fields"]}
        self.assertEqual(fields["active_key"].get("unique"), 1)
        self.assertEqual(fields["state"]["options"].split("\n"), list(flow.STATES))
        self.assertEqual({p["role"] for p in work["permissions"] + event["permissions"]}, {"System Manager"})
        self.assertFalse(any(p.get(k) for p in event["permissions"] for k in ("write", "delete", "create")))
        self.assertNotIn("Muster", json.dumps([f.get("label", "") for f in work["fields"] + event["fields"]]))


if __name__ == "__main__":
    unittest.main()
