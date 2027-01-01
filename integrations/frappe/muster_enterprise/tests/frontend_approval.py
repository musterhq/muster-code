"""Exact local frontend approval through the settings controller and signed-in home."""
import json
import unittest
from pathlib import Path
from unittest.mock import patch
import enterprise_skills as fixture
from muster_enterprise import api, hooks, policy
from muster_enterprise.muster_enterprise.doctype.muster_settings.muster_settings import MusterSettings

frappe = fixture.frappe
DIGEST = "a31b" * 16


class FrontendApproval(unittest.TestCase):
    def setUp(self):
        self.actor = fixture.EnterpriseSkills()
        self.actor.setUp()
        self.site = MusterSettings(frappe.get_single.return_value, organisation_name="Studio")
        frappe.get_single.return_value = self.site
        frappe.db.get_single_value.return_value = None

    # Spec: MUS-SPEC-02-1162AC (docs/spec/clauses/02-frontend-approval.md#mus-spec-02-1162ac)
    def test_scoped_frontend(self):
        self.assertIsNone(api.home()["frontend"])
        self.site.update(frontend_name="Design team 1.2",frontend_digest=DIGEST,frontend_enabled=0)
        self.site.validate()
        self.assertIsNone(api.home()["frontend"])
        self.site.frontend_enabled=1
        self.site.validate()
        self.assertEqual(api.home()["frontend"],dict(name="Design team 1.2",digest=DIGEST))
        with patch.object(frappe, "only_for", side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                self.site.validate()
        self.assertEqual(hooks.doc_events["Muster Settings"]["on_update"],"muster_enterprise.policy.invalidate")
        policy.invalidate(self.site)
        frappe.db.after_commit.add.assert_called_once()
        frappe.get_single.return_value=MusterSettings(self.site,site_id="other",frontend_enabled=0)
        self.assertIsNone(api.home()["frontend"])
        self.actor.token.status="Revoked"
        with self.assertRaises(PermissionError):
            api.home()

    # Spec: MUS-SPEC-02-1162AC
    def test_strict_input(self):
        for key,values in (
            ("frontend_digest",["", DIGEST.upper(), DIGEST+"\n", "g"*64, DIGEST[:-1], "*", True]),
            ("frontend_name",["", " ", "../folder", "https://host.test", "a"*41, "<b>UI</b>", "A\u202eB",
                              "bash -c 'x';", "C:\\Apps", "UI/Folder"]),
            ("frontend_enabled",["1",2,-1])
        ):
            for value in values:
                with self.subTest(field=key,value=value):
                    self.site.update(frontend_name="Studio",frontend_enabled=1,frontend_digest=DIGEST)
                    self.site[key]=value
                    with self.assertRaises(PermissionError):
                        self.site.validate()
                    self.assertIsNone(api.home()["frontend"])

    # Spec: MUS-SPEC-02-1162AC
    def test_schema(self):
        path=Path(__file__).resolve().parents[1]/"muster_enterprise/muster_enterprise/doctype/muster_settings/muster_settings.json"
        schema=json.loads(path.read_text())
        fields={f["fieldname"]:f for f in schema["fields"]}
        self.assertEqual(fields["frontend_enabled"]["default"],"0")
        self.assertEqual(fields["frontend_digest"]["length"],64)
        self.assertEqual(fields["frontend_name"]["length"],40)
        self.assertEqual([p["role"] for p in schema["permissions"] if p["write"]],["System Manager"])
        self.assertLess(schema["field_order"].index("branding_tab"),schema["field_order"].index("frontend_enabled"))


if __name__=="__main__":
    unittest.main()
