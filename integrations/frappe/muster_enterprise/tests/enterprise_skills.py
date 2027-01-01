"""Scoped employee skills. Exercise the real signed-in permission checks against synthetic records."""
import sys
import unittest
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.throw.side_effect = PermissionError("Denied")


class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__


sys.modules["frappe.model.document"] = SimpleNamespace(Document=Row)
from muster_enterprise import api


class EnterpriseSkills(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.session.user = "maya"
        frappe.get_request_header.return_value = "Bearer synthetic"
        frappe.utils.now_datetime.return_value = datetime(2026, 12, 1)
        self.token = Row(user="maya", client="desktop", status="Active", expiration_time=datetime(2027, 1, 1))
        frappe.db.get_value.side_effect = lambda kind, *a, **kw: self.token if kind == "OAuth Bearer Token" else 1
        frappe.get_doc.return_value = SimpleNamespace(is_public_client=lambda: True, skip_authorization=False,
                                                     user_has_allowed_role=lambda: True)
        frappe.get_single.return_value = Row(enabled=1, oauth_client="desktop", site_id="studio",
                                             mobile_client="", cli_client="", allow_agents=True, daily_limit=5000)
        frappe.conf = {"muster_models":{"internal":{"kind":"test"}}}
        self.workspace = Row(name="north", enabled=1, user_group="staff", allow_agent=True,
                             agent_profile="internal", daily_budget=5000)
        self.groups = {"maya":["staff", "buyers"], "lee":["staff"], "outsider":["buyers"]}
        self.grants = []
        self.skills = []
        self.queried = []
        frappe.get_all.side_effect = self.query
        self.restrictions = []

    def query(self, kind, filters, **kwargs):
        if kind == "User Group Member":
            self.assertEqual(filters["user"], frappe.session.user)
            self.assertEqual(filters["parenttype"], "User Group")
            self.assertEqual(filters["parentfield"], "user_group_members")
            return list(self.groups.get(filters["user"], []))
        if kind == "Muster Workspace":
            return [Row(self.workspace)] if self.workspace.user_group in filters["user_group"][1] else []
        if kind == "Muster Restriction":
            self.assertEqual(filters["employee"], frappe.session.user)
            return self.restrictions
        if kind == "Muster Skill Assignment":
            self.assertEqual(filters["workspace"], "north")
            self.assertEqual(filters["enabled"], 1)
            return self.grants  # Also return malformed and out-of-scope rows to test defensive checks.
        if kind == "Muster Skill":
            self.assertEqual(filters["enabled"], 1)
            self.assertEqual(filters["name"][0], "in")
            self.queried.extend(filters["name"][1])
            return self.skills
        self.fail("Unexpected read: " + kind)

    @staticmethod
    def assignment(**extra):
        return Row(dict(workspace="north", audience="Workspace", enabled=1, user_group="", user="",
                        skill="", allow_personal_skills=0, allow_personal_plugins=0), **extra)

    def list(self):
        return api.skills("north")

    # Spec: MUS-SPEC-02-1162S (docs/spec/clauses/02-work-skills.md#mus-spec-02-1162s)
    def test_scoped_catalog(self):
        empty = dict(site_id="studio", rows=[], personal_skills=False, personal_plugins=False, computer_use=False, public_web=False)
        self.assertEqual(self.list(), empty)
        self.skills = [Row(name=key, enabled=int(key!="off"), skill_title=key.title(), description="Guide",
                           instructions="Review " + key, owner="admin", private_notes="private", command="do not run")
                       for key in ("one","two","three","off","forbidden")]
        self.grants = [
            self.assignment(skill="one"),
            self.assignment(skill="one", audience="User", user="maya"),
            self.assignment(skill="two", audience="User Group", user_group="buyers", allow_personal_skills=1),
            self.assignment(skill="three", audience="User", user="maya"),
            self.assignment(skill="off", allow_personal_plugins=1),
            self.assignment(skill="forbidden", workspace="south", allow_personal_plugins=1),
            self.assignment(skill="forbidden", audience="User", user="outsider", allow_personal_plugins=1),
            self.assignment(skill="forbidden", audience="User Group", user_group="other", allow_personal_plugins=1),
            self.assignment(skill="forbidden", enabled=0, allow_personal_plugins=1),
            self.assignment(skill="forbidden", audience="Workspace", user="maya", allow_personal_plugins=1),
            self.assignment(skill="forbidden", audience="User Group", user_group="buyers", user="lee"),
            self.assignment(skill="forbidden", audience="Other", allow_personal_plugins=1),
        ]
        rows = [dict(id=k, name=k.title(), description="Guide", instructions="Review "+k)
                for k in ("one","three","two")]
        self.assertEqual(self.list(), dict(empty, rows=rows, personal_skills=True))
        self.assertNotIn("forbidden", self.queried)
        self.groups["maya"].remove("buyers")
        self.assertEqual(self.list(), dict(empty, rows=rows[:2]))
        self.grants.append(self.assignment(audience="User", user="lee", allow_personal_plugins=1))
        frappe.session.user = self.token.user = "lee"
        self.assertEqual(self.list(), dict(empty, rows=rows[:1], personal_plugins=True))
        self.skills[0].enabled = 0
        self.assertEqual(self.list(), dict(empty, personal_plugins=True))
        self.grants[-1].enabled = 0
        self.assertEqual(self.list(), empty)
        frappe.session.user = self.token.user = "outsider"
        with self.assertRaises(PermissionError):
            self.list()

    # Spec: MUS-SPEC-02-1162S
    def test_revoked_access_and_bad_flags(self):
        self.grants = [self.assignment(allow_personal_plugins="1"),self.assignment(allow_personal_skills=2)]
        self.assertEqual(self.list(), dict(site_id="studio", rows=[], personal_skills=False, personal_plugins=False, computer_use=False, public_web=False))
        for doc, field, blocked in ((self.workspace,"allow_agent",False),(self.workspace,"daily_budget",0),
                                    (self.token,"status","Revoked"),(self.token,"user","someone"),
                                    (self.token,"client","other")):
            with self.subTest(field=field):
                old = doc[field]
                doc[field] = blocked
                with self.assertRaises(PermissionError):
                    self.list()
                doc[field] = old
        self.restrictions = [Row(workspace="north", deny_agent=1)]
        with self.assertRaises(PermissionError):
            self.list()
        self.restrictions = []
        frappe.get_doc.return_value.user_has_allowed_role = lambda: False
        with self.assertRaises(PermissionError):
            self.list()
        frappe.get_doc.return_value.user_has_allowed_role = lambda: True
        frappe.get_request_header.return_value = ""
        with self.assertRaises(PermissionError):
            self.list()

    # Spec: MUS-SPEC-02-1162S
    def test_no_implicit_access_or_unbounded_content(self):
        self.grants = [self.assignment(skill="bad", allow_personal_plugins=1),
                       self.assignment(skill="missing", allow_personal_skills=1)]
        self.skills = [Row(name="bad", enabled=1, skill_title="Invalid", instructions="x"*3001)]
        self.assertEqual(self.list(), dict(site_id="studio", rows=[], personal_skills=False, personal_plugins=False, computer_use=False, public_web=False))
        self.skills = [Row(name=str(i), enabled=1, skill_title=str(i), instructions="Review") for i in range(101)]
        self.grants = [self.assignment(skill=skill.name) for skill in self.skills]
        with self.assertRaises(PermissionError):
            self.list()
        self.skills.pop()
        self.assertEqual(len(self.list()["rows"]), 100)
        for value in ("", ["in", ["north"]], "north ", "south"):
            with self.assertRaises(PermissionError):
                api.skills(value)

    # Spec: MUS-SPEC-02-1162S
    def test_admin_validation_and_invalidation(self):
        from muster_enterprise.muster_enterprise.doctype.muster_skill.muster_skill import MusterSkill
        from muster_enterprise.muster_enterprise.doctype.muster_skill_assignment.muster_skill_assignment import MusterSkillAssignment
        skill = MusterSkill(skill_title="Review", instructions="Compare the figures.", description="Guide", enabled=1)
        grant = MusterSkillAssignment(self.assignment(skill="test"))
        with patch.object(frappe, "only_for", side_effect=PermissionError):
            for doc in (skill,grant):
                with self.assertRaises(PermissionError):
                    doc.validate()
        for doc in (skill,grant):
            doc.validate()
            doc.on_update()
            doc.on_trash()
        self.assertEqual(frappe.db.after_commit.add.call_count,4)
        for bad in (self.assignment(), self.assignment(user="maya",skill="one"),
                    self.assignment(audience="User",skill="one"), self.assignment(audience="User Group",skill="one"),
                    self.assignment(audience="User",user="Guest",skill="one")):
            with self.assertRaises(PermissionError):
                MusterSkillAssignment(bad).validate()
        for body in ("  ", "x"*3001, "unsafe\x00control"):
            with self.assertRaises(PermissionError):
                MusterSkill(skill, instructions=body).validate()


if __name__ == "__main__":
    unittest.main()
