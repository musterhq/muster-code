"""Real home and Settings controller with synthetic identities."""
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import enterprise_skills as fixture
from muster_enterprise import api
from muster_enterprise.muster_enterprise.doctype.muster_settings.muster_settings import MusterSettings

frappe = fixture.frappe
KEYS = """app inbox new_chat search projects discussion board team notes settings skills memory connections
drafts records orders pinned chats workspace agent automations ledger access browser computer files message
send sign_out appearance notifications account commands""".split()


class Branding(unittest.TestCase):
    def setUp(self):
        self.actor = fixture.EnterpriseSkills()
        self.actor.setUp()
        self.actor.workspace.update(agent_name="Mira",allow_projects=0)
        self.site = MusterSettings(frappe.get_single.return_value, organisation_name="North")
        frappe.get_single.return_value = self.site
        frappe.db.get_single_value.return_value = None

    # Spec: MUS-SPEC-13-1211A (docs/spec/clauses/13-1207-private-room-1207.md#mus-spec-13-1211a)
    def test_disconnect_implementation_board(self):
        row = self.actor.workspace
        self.site.update(allow_records=1, allow_projects=1, allow_agent=1)
        row.update(allow_projects=1, team_configured=1, flow_enabled=1,
                   allow_records=1, allow_agent=1, allow_project_orchestration=1,
                   allow_project_discussion=1, erp_project=None, muster_project=None)
        for link in ("demo", None, "", "demo"):
            row.flow_project = link
            workspace = api.home()["workspaces"][0]
            self.assertEqual(workspace["implementation_room"], bool(link))
            self.assertTrue(workspace["project_catalog"])
            self.assertTrue(workspace["project_discussion"])
            self.assertNotIn("flow_project", workspace)

    # Spec: MUS-SPEC-02-1162AB (docs/spec/clauses/02-branding.md#mus-spec-02-1162ab)
    def test_authenticated_home(self):
        original = api.home()
        self.assertEqual(original["labels"], {})
        self.site.update(label_app="कार्यस्थल",label_agent="सहायक",label_notes="எனது குறிப்புகள்",
                         label_inbox="સંદેશા",label_not_a_field="private")
        self.site.validate()
        result = api.home()
        self.assertEqual(result["labels"],dict(app="कार्यस्थल",agent="सहायक",notes="எனது குறிப்புகள்",inbox="સંદેશા"))
        self.assertEqual(result["workspaces"][0]["agent_name"],"Mira")
        self.assertEqual({**result,"labels":{}},original)
        self.site.label_inbox=""
        self.site.validate()
        self.assertNotIn("inbox",api.home()["labels"])
        frappe.get_single.return_value=MusterSettings(self.site,site_id="south",label_app=None)
        self.assertNotIn("app",api.home()["labels"])
        self.actor.token.status="Revoked"
        with self.assertRaises(PermissionError):
            api.home()

    # Spec: MUS-SPEC-02-1162AB
    def test_admin_schema(self):
        schema=json.loads((Path(__file__).resolve().parents[1]/"muster_enterprise/muster_enterprise/doctype/muster_settings/muster_settings.json").read_text())
        self.assertEqual([p["role"] for p in schema["permissions"] if p["write"]],["System Manager"])
        fields={f["fieldname"]:f for f in schema["fields"]}
        self.assertEqual(fields["branding_tab"]["label"],"Branding & labels")
        self.assertEqual(fields["branding_tab"]["fieldtype"],"Tab Break")
        self.assertEqual({k for k in fields if k.startswith("label_")},{"label_"+k for k in KEYS})
        self.assertEqual(set(fields),set(schema["field_order"]))
        for key in KEYS:
            field=fields["label_"+key]
            self.assertEqual((field["fieldtype"],field["length"]),("Data",40))
            self.assertFalse(field.get("reqd") or field.get("default"))
        for name in ("widget_team_discussion","widget_project_tasks"):
            self.assertEqual((fields[name]["fieldtype"],fields[name]["default"]),("Check","0"))
        self.site.label_app="Studio"
        with patch.object(frappe,"only_for",side_effect=PermissionError) as check:
            with self.assertRaises(PermissionError):
                self.site.validate()
            check.assert_called_once_with("System Manager")

    # Spec: MUS-SPEC-02-1162AB
    def test_builtin_widgets(self):
        self.assertEqual(api.home()["team_widgets"],[])
        self.site.widget_team_discussion=1
        self.assertEqual(api.home()["team_widgets"],["discussion"])
        self.site.widget_project_tasks=1
        self.assertEqual(api.home()["team_widgets"],["discussion","tasks"])
        self.site.widget_team_discussion="<script>"
        self.site.widget_project_tasks=2
        self.assertEqual(api.home()["team_widgets"],[])
        with self.assertRaises(PermissionError):
            self.site.validate()
        self.site.widget_team_discussion=0
        self.site.widget_project_tasks=1
        with patch.object(frappe,"only_for",side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                self.site.validate()

    # Spec: MUS-SPEC-02-1162AB
    def test_unsafe_or_confusing_values(self):
        self.site.label_inbox="Team mail"
        for value in ("   ","a"*41,"<img src=x>","Ｘ＜b＞","&lt;b&gt;","\x00Hello","New\nline",
                      "Send\u202e","Sign\u200bout","Open\u2068","---","１２３","log\ttext"," TeAm-mail ",
                      "Settings","S e t t i n g s","Ｓｅｎｄ","javascript:alert(1)",{"x":"bad"}):
            with self.subTest(value=value):
                self.site.label_projects=value
                with self.assertRaises(PermissionError):
                    self.site.validate()
                self.assertEqual(api.home()["labels"],{})


if __name__=="__main__":
    unittest.main()
