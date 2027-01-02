"""Exercise the same workflow on a disposable bench or a dependency-free adapter."""
from types import SimpleNamespace as Row
import sys
import json
import unittest
from unittest.mock import Mock, patch

if __name__ == "__main__" or "frappe" not in sys.modules:
    import os
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
    frappe = sys.modules["frappe"] = Mock()
    frappe.whitelist = lambda **kw: lambda fn: fn
    frappe.PermissionError = PermissionError
    frappe.DoesNotExistError = LookupError
    frappe.throw.side_effect = PermissionError("Denied")
    from datetime import datetime
    frappe.utils.now_datetime.return_value = datetime(2026, 1, 1)
    def value(kind, key, *args, **kwargs):
        if kind == "OAuth Bearer Token":
            return Row(user=frappe.session.user, client="test", status="Active", expiration_time=datetime(2027, 1, 1))
        return 1
    frappe.db.get_value.side_effect = value
    frappe.get_single.return_value = Row(enabled=1, site_id="demo", daily_limit=200, block_orders=False, allow_browser=False,allow_inbox=False,allow_drawings=False,allow_drafts=False,allow_documents=False, allow_records=False, allow_routines=False, block_team=False, allow_github=False, allow_autodesk=False, allow_gmail=False, allow_drive=False, block_notes=False, show_model=False, allow_agents=0, allow_learning=0, oauth_client="test", mobile_client="phone", cli_client=None, organisation_name="Test")
    from muster_enterprise import api
else:
    import frappe
    from muster_enterprise import api


class Access(unittest.TestCase):
    def managed(self):
        from copy import copy
        from collections import defaultdict
        class Data(defaultdict):
            __getattr__ = dict.get
            __setattr__ = dict.__setitem__
        frappe.get_request_header.return_value = "Bearer fixture"
        frappe.session.user = "buyer"
        frappe.get_doc.side_effect = None
        frappe.get_doc.return_value = Row(is_public_client=lambda: True, skip_authorization=False,
                                          user_has_allowed_role=lambda: True)
        site = copy(frappe.get_single.return_value)
        self.addCleanup(setattr, frappe.get_single, "return_value", frappe.get_single.return_value)
        frappe.get_single.return_value = site
        site.allow_learning = 1
        site.memory_mode = "Publish and recall approved lessons"
        workspace = Data(None, name="north", workspace_title="North", private_notes=1,
                         allow_learning=1, reviewer_group="Review", recall_lessons=1,
                         industry="General", erp_project="P1")
        groups, restrictions = ["North"], []
        def get_all(kind, filters, **kwargs):
            if kind == "User Group Member": return groups
            if kind == "Muster Restriction": return restrictions
            if kind == "Muster Workspace": return [Data(None, workspace)]
            self.fail(kind)
        frappe.get_all.side_effect = get_all
        return site, workspace, groups, restrictions, Data(None, workspace="north")

    # Spec: MUS-SPEC-13-1118A
    def test_managed_navigation(self):
        site, workspace, groups, restrictions, rule = self.managed()
        groups.append("Review")
        home = lambda: api.home()["workspaces"][0]
        self.assertFalse(home()["memory_navigation"])
        self.assertTrue(api.workspaces("buyer")[0].recall_lessons)
        with self.assertRaises(PermissionError):
            api.lessons("north")
        site.show_memory = 1
        self.assertFalse(home()["memory_navigation"])
        workspace.show_memory = 1
        self.assertTrue(home()["memory_navigation"])
        self.assertFalse(home()["projects"])
        rule.deny_memory_navigation = 1
        restrictions.append(rule)
        self.assertFalse(home()["memory_navigation"])
        self.assertTrue(home()["private"])
        self.assertTrue(api.workspaces("buyer")[0].recall_lessons)

    # Spec: MUS-SPEC-13-1339J
    def test_home_names_google_setup_still_missing(self):
        site, workspace, *_ = self.managed()
        home = lambda: api.home()["workspaces"][0]
        self.assertEqual((home()["gmail"], home()["needs_setup"]), (False, []))
        site.allow_gmail = site.allow_drive = 1
        workspace.allow_gmail = workspace.allow_drive = 1
        from muster_enterprise import google
        with patch.object(google, "configured", return_value=False):
            self.assertEqual((home()["gmail"], home()["drive"], home()["needs_setup"]), (False, False, ["gmail", "drive"]))
        with patch.object(google, "configured", side_effect=lambda key=None: key.lower() == "gmail"):
            self.assertEqual((bool(home()["gmail"]), home()["drive"], home()["needs_setup"]), (True, False, ["drive"]))
        workspace.allow_drive = 0
        with patch.object(google, "configured", return_value=True):
            self.assertEqual((bool(home()["gmail"]), home()["needs_setup"]), (True, []))

    # Spec: MUS-SPEC-13-1339I
    def test_home_says_whether_flow_tools_can_load(self):
        site, workspace, *_ = self.managed()
        home = lambda: api.home()["workspaces"][0]
        self.assertFalse(home()["flow"])
        site.allow_agents = site.allow_records = 1
        workspace.allow_agent = workspace.allow_records = 1
        installed = patch.object(frappe, "get_installed_apps", return_value=["frappe"])
        installed.start()
        self.addCleanup(installed.stop)
        self.assertFalse(home()["flow"], "Flow is off for the workspace")
        workspace.flow_enabled = 1
        self.assertTrue(home()["flow"])
        site.allow_records = 0
        self.assertFalse(home()["flow"], "Flow tools need record access")

    # Spec: MUS-SPEC-13-1118A
    def test_memory_navigation_requires_reviewer(self):
        site, workspace, groups, restrictions, rule = self.managed()
        site.show_memory = workspace.show_memory = 1
        home = lambda: api.home()["workspaces"][0]
        row = api.workspaces("buyer")[0]
        self.assertFalse(row.reviewer)
        self.assertFalse(row.show_memory)
        self.assertTrue(row.recall_lessons)
        self.assertTrue(row.allow_learning)
        self.assertFalse(home()["memory_navigation"])
        self.assertFalse(home()["learning"])
        self.assertFalse(home()["reviewer"])
        self.assertTrue(home()["private"])
        for call in (lambda: api.lessons("north"), lambda: api.propose("north", "Body", "Reason"),
                     lambda: api.review("north", "L1", "Approve", "v1")):
            with self.assertRaises(PermissionError):
                call()
        groups.append("Review")
        self.assertTrue(home()["memory_navigation"])
        self.assertTrue(home()["reviewer"])
        site.show_memory = 0
        self.assertFalse(home()["memory_navigation"])
        site.show_memory = 1
        workspace.show_memory = 0
        self.assertFalse(home()["memory_navigation"])
        workspace.show_memory = 1
        rule.deny_memory_navigation = 1
        restrictions.append(rule)
        self.assertFalse(home()["memory_navigation"])
        self.assertTrue(api.workspaces("buyer")[0].recall_lessons)
        restrictions.clear()
        groups.remove("Review")
        workspace.reviewer = 1
        self.assertFalse(api.workspaces("buyer")[0].show_memory)

    # Spec: MUS-SPEC-13-1118B
    def test_managed_project(self):
        site, workspace, groups, restrictions, rule = self.managed()
        frappe.get_installed_apps.return_value = ["erpnext"]
        readable, writable = True, False
        from muster_enterprise import site_records
        site.allow_records = workspace.allow_records = 1
        workspace.record_kinds = "Task"
        frappe.utils.strip_html.side_effect = lambda value: __import__("re").sub(r"<[^>]*>", "", value)
        comment = ["Inspected"]
        frappe.get_meta.return_value.has_field.side_effect = lambda field: field == "project"
        frappe.get_meta.return_value.fields = [Row(fieldname="project", fieldtype="Link",
                                                  options="Project", is_virtual=False)]
        field = dict(key="priority", type="Select", options=["High", "Low"], required=True, limit=20)
        policy = patch.object(site_records, "form", side_effect=lambda row, doc: [field] if writable else [])
        policy.start()
        self.addCleanup(policy.stop)
        task = Row(name="T1", project="P1", subject="Inspect", status="Open", modified="v1",
                   priority="High", exp_end_date=None, description="Check valve",
                   depends_on=[Row(task="T2"), Row(task="hidden")], save=Mock(),
                   check_permission=Mock(), apply_fieldlevel_read_permissions=Mock())
        task.get = lambda k: getattr(task, k, None)
        task.update = lambda changes: vars(task).update(changes)
        def fetch(kind, filters, **kwargs):
            if kind == "Project":
                self.assertEqual(filters, {"name":"P1"})
                return [dict(name="P1", project_name="Mill")] if readable else []
            if kind in ("Comment", "ToDo"):
                self.assertEqual(set(filters["reference_name"][1]), {"T1", "T2"})
                return [dict(reference_name="T1", content=comment[0], allocated_to="buyer")]
            self.assertEqual(kind, "Task")
            self.assertEqual(filters["project"], "P1")
            return [dict(name=name) for name in ("T1","T2") if filters.get("name", name) == name]
        frappe.get_list.side_effect = fetch
        self.addCleanup(setattr, frappe.get_list, "side_effect", None)
        frappe.has_permission.side_effect = lambda kind, action, **kw: action == "read" or writable
        self.addCleanup(setattr, frappe.has_permission, "side_effect", None)
        oauth = frappe.get_doc.return_value
        def doc(kind, name, **kw):
            if kind == "OAuth Client": return oauth
            self.assertEqual(kind, "Task")
            return task if name == "T1" else Row(**{**vars(task), "name":"T2", "depends_on":[]})
        frappe.get_doc.side_effect = doc
        self.assertFalse(api.home()["workspaces"][0]["projects"])
        site.allow_projects = 1
        with self.assertRaises(PermissionError): api.project("north")
        workspace.allow_projects = 1
        result = api.project("north")["rows"]
        self.assertEqual(result[1]["dependencies"], '["T2"]')
        self.assertEqual(result[1]["description"], "Check valve")
        self.assertEqual(result[1]["editable"], "0")
        self.assertEqual(result[1]["owner"], "buyer")
        self.assertEqual(result[1]["evidence"], "Inspected")
        import datetime
        task.exp_end_date = datetime.datetime(2027, 1, 15, 0, 0)
        task.description = "<p>Pour slab&nbsp;now</p><script>steal()</script>{{ secret }}<br>&lt;b&gt; &amp; next"
        comment[0] = "Checked&nbsp;&amp;&#160;ok<img src=x onerror=1>"
        result = api.project("north")["rows"]
        self.assertEqual(result[1]["due"], "2027-01-15")
        self.assertEqual(result[1]["description"], "Pour slab now\n\n&lt;b&gt; & next")
        self.assertEqual(result[1]["evidence"], "Checked & ok")
        task.exp_end_date = "2027-01-15 00:00:00"
        self.assertEqual(api.project("north")["rows"][1]["due"], "2027-01-15")
        task.exp_end_date, task.description, comment[0] = None, "Check valve", "Inspected"
        def edit(name="T1", base="v1"):
            return api.project_priority("north", name, base, "Low")
        with self.assertRaises(PermissionError): edit()
        writable = True
        with self.assertRaises(PermissionError): edit("foreign")
        self.assertIn("changed", edit(base="stale")["rows"][0]["notice"])
        task.save.assert_not_called()
        edit()
        task.save.assert_called_once_with()
        self.assertEqual(task.priority, "Low")
        # Spec: MUS-SPEC-13-1118C
        focused = api.project("north", "0", "T1")["rows"]
        self.assertEqual([r["id"] for r in focused], ["P1", "T1"])
        self.assertEqual(focused[0]["focus"], "T1")
        self.assertEqual(focused[1]["dependencies"], '["T2"]')
        missing = api.project("north", "0", "foreign")["rows"]
        self.assertEqual(len(missing), 1)
        self.assertIn("no longer available", missing[0]["notice"])
        self.assertNotIn("foreign", json.dumps(missing))
        for bad in ("7", "-100", "abc", "1e3"):
            with self.assertRaises(PermissionError): api.project("north", bad)
        pages = []
        def paged(kind, filters, **kwargs):
            if kind == "Task" and "name" not in filters:
                pages.append(kwargs.get("limit_start"))
                total = [dict(name="T%d" % i) for i in range(250)]
                return total[kwargs["limit_start"]:kwargs["limit_start"] + kwargs["limit_page_length"]]
            if kind in ("Comment", "ToDo"):
                return []
            return fetch(kind, filters, **kwargs)
        frappe.get_list.side_effect = paged
        frappe.get_doc.side_effect = lambda kind, name, **kw: (doc(kind, name) if kind != "Task" else
            (_ for _ in ()).throw(LookupError()) if name == "T150" else Row(**{**vars(task), "name": name, "depends_on": []}))
        second = api.project("north", "100")["rows"]
        self.assertEqual((second[0]["start"], second[0]["next"], len(second)), ("100", "200", 100))
        self.assertIn("changed access", second[0]["notice"])
        last = api.project("north", "200")["rows"]
        self.assertEqual((last[0]["next"], last[0]["truncated"], len(last)), ("", "0", 51))
        self.assertEqual(pages, [100, 200])
        frappe.get_list.side_effect, frappe.get_doc.side_effect = fetch, doc
        rule.deny_projects = 1
        restrictions.append(rule)
        with self.assertRaises(PermissionError): api.project("north")
        restrictions.clear()
        readable = False
        with self.assertRaises(PermissionError): api.project("north")
        readable = True
        groups.clear()
        with self.assertRaises(PermissionError): api.project("north")
        with self.assertRaises(PermissionError): edit()
        task.save.assert_called_once_with()

    # Spec: MUS-SPEC-13-1118A
    # Spec: MUS-SPEC-13-1119A
    def test_new_grants_default_off_and_migrate(self):
        import json, os
        from pathlib import Path
        root = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))),
                            "muster_enterprise", "muster_enterprise", "doctype")
        load = lambda name: json.loads(Path(root, name, name + ".json").read_text())
        fields = {"muster_settings": ("show_memory", "allow_projects", "allow_mattermost"),
                  "muster_workspace": ("show_memory", "allow_projects", "allow_mattermost"),
                  "muster_restriction": ("deny_memory_navigation", "deny_projects", "deny_mattermost"),
                  "muster_connection": ()}
        for name, flags in fields.items():
            doc = load(name)
            self.assertGreater(doc["modified"], "2026-12-26 22:20:00", name)
            by = {f["fieldname"]: f for f in doc["fields"]}
            self.assertEqual(set(doc["field_order"]), set(by), name)
            for flag in flags:
                self.assertEqual(by[flag]["fieldtype"], "Check", flag)
                self.assertIn(by[flag].get("default", "0"), ("0", 0), flag)
        self.assertIn("mattermost", load("muster_connection")["fields"][
            [f["fieldname"] for f in load("muster_connection")["fields"]].index("service")]["options"].split("\n"))

    def test_oauth(self):
        # Spec: MUS-SPEC-13-1099C
        frappe.session.user = "buyer"
        frappe.get_doc.return_value = Row(is_public_client=lambda:True, skip_authorization=False, user_has_allowed_role=lambda:True)
        for header in ("", "token key:secret", "Basic secret", "Bearer "):
            frappe.get_request_header.return_value = header
            with self.assertRaises(PermissionError):
                api.home()

    def test_stale_or_foreign_grant(self):
        # Spec: MUS-SPEC-13-1124A
        from datetime import datetime
        frappe.session.user = "buyer"
        frappe.get_request_header.return_value = "Bearer fixture"
        good = dict(user="buyer", client="test", status="Active", expiration_time=datetime(2027, 1, 1))
        client = dict(public=True, skip=False, role=True)
        state = {"grant": dict(good), "enabled": 1}
        def value(kind, key, *args, **kwargs):
            if kind == "OAuth Bearer Token":
                return Row(**state["grant"]) if state["grant"] else None
            if kind == "User":
                return state["enabled"]
            return 1
        def get_doc(kind, *args):
            self.assertEqual(kind, "OAuth Client")
            return Row(is_public_client=lambda: client["public"], skip_authorization=client["skip"],
                       user_has_allowed_role=lambda: client["role"])
        with patch.object(frappe.db, "get_value", side_effect=value), \
                patch.object(frappe, "get_doc", side_effect=get_doc):
            self.assertEqual(api.member()[1], "buyer")
            for change in ({"status": "Revoked"}, {"expiration_time": datetime(2025, 12, 31)},
                           {"expiration_time": None}, {"user": "lead"}, {"client": "other-site"},
                           {"client": None}):
                state["grant"] = dict(good, **change)
                with self.assertRaises(PermissionError, msg=change):
                    api.member()
            state["grant"] = None
            with self.assertRaises(PermissionError):
                api.member()
            state["grant"] = dict(good)
            for change in ({"role": False}, {"skip": True}, {"public": False}):
                client.update(change)
                with self.assertRaises(PermissionError, msg=change):
                    api.member()
                client.update(public=True, skip=False, role=True)
            state["enabled"] = 0
            with self.assertRaises(PermissionError):
                api.member()
            state["enabled"] = 1
            self.assertEqual(api.member()[1], "buyer")

    def test_workspace(self):
        frappe.get_request_header.return_value = "Bearer fixture"

        # Spec: MUS-SPEC-13-1099B
        frappe.get_list.reset_mock()
        members = {"buyer", "lead"}
        inbox = []
        workspace = Row(name="north", workspace_title="North", private_notes=1,
                        team_messages=1, allow_orders=1, allow_agent=0, agent_avatar="spark",agent_description="",agent_name="", agent_profile="", daily_budget=100, allow_learning=0, industry="General", erp_company="", erp_project="Project 1")
        def get_all(doctype, filters, **kwargs):
            if doctype == "User Group Member":
                return ["A"] if filters["user"] in members else []
            if doctype == "Muster Restriction": return []
            if doctype == "Muster Workspace":
                return [workspace] if "A" in filters["user_group"][1] else []
            self.assertEqual(doctype, "Muster Message")
            return [m for m in inbox if all(m[k] == v for k, v in filters.items())][::-1]

        frappe.get_all.side_effect = get_all
        frappe.get_installed_apps.return_value = ["erpnext"]
        frappe.has_permission.return_value = False
        client = Row(is_public_client=lambda: True, skip_authorization=False, user_has_allowed_role=lambda: True)
        def get_doc(data, *args):
            if data == "OAuth Client":
                return client
            return Row(insert=lambda **kw: inbox.append(dict(data, owner=frappe.session.user)))
        frappe.get_doc.side_effect = get_doc
        frappe.session.user = "buyer"
        api.post("north", "Private", "private note")
        api.post("north", "Team", "ready")
        self.assertEqual(api.messages("north", "Private")["rows"][0]["body"], "private note")
        frappe.session.user = "lead"
        self.assertEqual(api.messages("north", "Private")["rows"], [])
        self.assertEqual(api.messages("north", "Team")["rows"][0]["body"], "ready")
        with self.assertRaises(PermissionError):
            api.orders("north")
        frappe.get_list.assert_not_called()
        frappe.has_permission.return_value = True
        frappe.get_list.return_value = [{"name": "PO-1"}]
        self.assertTrue(api.orders("north")["rows"])
        self.assertEqual(frappe.get_list.call_args.kwargs["filters"], {"project": "Project 1"})
        members.remove("lead")
        self.assertEqual(api.home()["workspaces"], [])
        for method, args in [(api.post, ("north", "Team", "hello")), (api.messages, ("north", "Team")),
                             (api.orders, ("north",)), (api.messages, ("south", "Private"))]:
            with self.assertRaises(PermissionError):
                method(*args)


if __name__ == "__main__":
    unittest.main()
