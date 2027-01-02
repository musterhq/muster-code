"""Run the actual workspace policy and model resolver against synthetic grants."""
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.throw.side_effect = PermissionError("Denied")
frappe.conf = {"muster_models": {"Standard": {"kind": "base"}}}


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


sys.modules["frappe.model.document"] = SimpleNamespace(Document=Row)
from muster_enterprise import api, agent, policy
from muster_enterprise import compat
compat.flow_installed = lambda: True  # A site with Frappe Flow (v16). tests/flow_absent.py covers a v15 site.


class ModelAssignments(unittest.TestCase):
    # Spec: MUS-SPEC-02-1162AE (docs/spec/clauses/02-model-assignments.md#mus-spec-02-1162ae)
    def test_model_routing(self):
        site = Row(enabled=1, site_id="fixture", organisation_name="Studio", allow_agents=1, daily_limit=500,
                   show_model=1)
        rule = Row(workspace="north", daily_limit=120)
        grant = Row(workspace="north", user="maya", model="Flow · Review", enabled=1)
        model = Row(name="Review", model_id="Provider/reviewer", provider="Provider", enabled=1, embedding=0,
                    roles=[Row(role="Reviewer")], has_permission=lambda role: True)
        provider = Row(name="Provider", enabled=1, api="chat_completions", base_url="https://provider.example")
        frappe.get_doc.side_effect = lambda dt, name: {"Flow Model": model, "Flow Provider": provider}[dt]
        frappe.get_roles.return_value = ["Reviewer"]
        frappe.get_list.return_value = ["Review"]
        frappe.get_installed_apps.return_value = []
        def rows(dt, filters, **kw):
            if dt == "User Group Member":
                return [] if filters["user"] == "outsider" else ["Staff"]
            if dt == "Muster Workspace":
                return [Row(name=name, workspace_title=name, user_group="Staff", enabled=1, allow_agent=1,
                            agent_profile="Standard", daily_budget=900, industry="General") for name in ("north", "south")]
            if dt == "Muster Restriction":
                return [rule] if filters["employee"] == "maya" else []
            self.fail(dt)
        frappe.get_all.side_effect = rows
        def read(kind, filters, *args, **kw):
            self.assertEqual(kind, "Muster Model Assignment")
            return grant if all(grant[k] == v for k, v in filters.items()) else None
        frappe.db.get_value.side_effect = read
        def load(user="maya"):
            frappe.session.user = user
            return api.workspaces(user)
        with patch.object(api, "settings", return_value=site):
            north, south = load()
            self.assertEqual(north.agent_profile, grant.model)
            self.assertEqual(agent.profile(north)["model"], "reviewer")
            self.assertEqual(north.daily_budget, 120)
            self.assertEqual(south.agent_profile, "Standard")
            self.assertEqual(load("lee")[0].agent_profile, "Standard")
            self.assertEqual(load("outsider"), [])
            for name, field, value in [(provider,"enabled",0), (model,"enabled",0), (grant,"model","missing")]:
                with patch.dict(name,{field:value}):
                    blocked = load()[0]
                    self.assertFalse(api.agent_available(blocked))
                    self.assertFalse(blocked.allow_agent)
            frappe.get_roles.return_value = []
            self.assertFalse(load()[0].allow_agent)
            frappe.get_roles.return_value = ["Reviewer"]
            with patch.dict(site, daily_limit=0):
                capped = load()[0]
                self.assertEqual(capped.daily_budget, 0)
                self.assertFalse(api.agent_available(capped))
            with patch.dict(site, allow_agents=0):
                self.assertFalse(load()[0].allow_agent)
            grant.enabled = 0
            self.assertEqual(load()[0].agent_profile, "Standard")
            grant.enabled = 1
            rule.deny_agent = 1
            denied = load()[0]
            self.assertFalse(denied.allow_agent)
            self.assertEqual(denied.agent_profile, "Standard")
            rule.deny_agent = 0
            rule.disabled = 1
            self.assertEqual([r.name for r in load()], ["south"])

    # Spec: MUS-SPEC-02-1162AE
    def test_manager_form(self):
        from muster_enterprise.muster_enterprise.doctype.muster_model_assignment.muster_model_assignment import MusterModelAssignment
        base = ROOT / "muster_enterprise/muster_enterprise"
        schema = json.loads((base / "doctype/muster_model_assignment/muster_model_assignment.json").read_text())
        self.assertEqual([r["role"] for r in schema["permissions"]], ["System Manager"])
        self.assertFalse(any(p.get("share") for p in schema["permissions"]))
        links = json.loads((base / "sidebar/muster_enterprise/muster_enterprise.json").read_text())["items"]
        self.assertTrue(any(i.get("link_to") == "Muster Model Assignment" for i in links))
        doc = MusterModelAssignment(workspace="north", user="maya", enabled=1, model="Standard")
        frappe.db.after_commit.add.reset_mock()
        with patch.object(frappe, "only_for", side_effect=PermissionError):
            with self.assertRaises(PermissionError): doc.validate()
            with self.assertRaises(PermissionError): doc.on_trash()
        with patch("muster_enterprise.assigned_models.available", return_value=["Standard"]):
            doc.validate()
            doc.on_update()
            doc.on_trash()
            self.assertEqual(frappe.db.after_commit.add.call_count, 2)
            for value in ["", "bad model", "Standard\n"]:
                doc.model = value
                with self.assertRaises(PermissionError): doc.validate()
            doc.enabled = 0
            doc.model = "Retired"
            doc.validate()  # A model's removal cannot prevent turning off its assignment.


if __name__ == "__main__":
    unittest.main()
