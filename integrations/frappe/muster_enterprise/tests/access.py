"""Exercise the same workflow on a disposable bench or a dependency-free adapter."""
from types import SimpleNamespace as Row
import sys
import unittest
from unittest.mock import Mock

if __name__ == "__main__":
    import os
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
    frappe = sys.modules["frappe"] = Mock()
    frappe.whitelist = lambda **kw: lambda fn: fn
    frappe.PermissionError = PermissionError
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


class Access(unittest.TestCase):
    def test_oauth(self):
        # Spec: MUS-SPEC-13-1099C
        frappe.session.user = "buyer"
        frappe.get_doc.return_value = Row(is_public_client=lambda:True, skip_authorization=False, user_has_allowed_role=lambda:True)
        for header in ("", "token key:secret", "Basic secret", "Bearer "):
            frappe.get_request_header.return_value = header
            with self.assertRaises(PermissionError):
                api.home()

    def test_workspace(self):
        frappe.get_request_header.return_value = "Bearer fixture"

        # Spec: MUS-SPEC-13-1099B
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
