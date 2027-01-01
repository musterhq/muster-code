"""Rollback-only native team and resident acceptance checks on the two disposable sites."""
import uuid
from contextlib import ExitStack
from unittest.mock import patch, MagicMock
import frappe
from muster_enterprise import agent, api, projects, project_worker, project_delegation as work, always_on


def check():
    user = frappe.session.user
    assert user == "Administrator"
    workspace = frappe.db.get_value("Muster Workspace", {}, "name")
    settings = frappe._dict(site_id="fixture", enabled=1, allow_agents=1, oauth_client="fixture", resident_limit=2)
    doc = frappe.get_doc("Muster Workspace", workspace)
    assert not doc.allow_admin_schedules and not doc.allow_admin_delegation
    flags = dict(allow_projects=1, allow_project_creation=1, allow_project_discussion=1, enabled=1,
                 team_configured=1, team_assignments=1, team_background=1, allow_agent=1,
                 allow_admin_delegation=1, allow_admin_schedules=1, resident_limit=1)
    frappe.db.set_value("Muster Workspace", workspace, flags)
    row = frappe._dict(name=workspace, daily_budget=100000, agent_profile="fixture", **flags)
    doc.set("team_agents", [])
    for role in ("Lead", "Analyst", "Reviewer"):
        doc.append("team_agents", dict(member_id=role.lower(), display_name=role, role_title=role,
                                       manager_id="" if role=="Lead" else "lead", active=1)).db_insert()
    get_doc, get_single = frappe.get_doc, frappe.get_single
    oauth = MagicMock(skip_authorization=False)
    with ExitStack() as stack:
        def stub(obj, key, **kwargs):
            return stack.enter_context(patch.object(obj, key, **kwargs))
        stub(frappe, "get_doc", side_effect=lambda *a, **k: oauth if a and a[0]=="OAuth Client" else get_doc(*a, **k))
        stub(frappe, "get_single", side_effect=lambda dt,*a,**k: settings if dt=="Muster Settings" else get_single(dt,*a,**k))
        stub(api, "settings", return_value=settings)
        stub(api, "workspaces", return_value=[row])
        stub(api, "member", return_value=(settings,user))
        stub(api, "access", return_value=(settings,user,row))
        stub(api, "agent_available", return_value=True)
        stub(agent, "profile", return_value={"model":"fixture"})
        stub(frappe.db, "commit")
        stub(frappe.db, "rollback")
        stub(frappe, "enqueue")
        stub(frappe, "publish_realtime")
        # Spec: MUS-SPEC-13-1212A
        project = projects.create(workspace,"Private review","private",str(uuid.uuid4()),'["Check"]')["rows"][0]["id"]
        task = projects.board(workspace,project=project)["rows"][1]["id"]
        replies = stub(agent, "complete", side_effect=['{"analyst":"Check total"}', "Evidence: 12 + 13 = 25",
                       '{"verdict":"approve","note":"Arithmetic checks out"}', "Total is 25"])
        api.project_direct(workspace, task, "Check 12 plus 13", str(uuid.uuid4()), project=project)
        root = frappe.db.get_value(work.WORK, {"task":task}, "name")
        assert root
        project_worker.run(root)
        child = frappe.db.get_value(work.WORK, {"parent_work":root}, "name")
        assert child
        project_worker.run(child)
        assert frappe.db.get_value(work.WORK, child, "state") == "handed_back"
        project_worker.run(root)
        assert replies.call_count == 4 and frappe.db.get_value(work.WORK, root, "result") == "Total is 25"
        # Spec: MUS-SPEC-13-1212B
        stub(agent, "answer", return_value=("Total is 25", 10, {}))
        job = always_on.create(workspace,"Daily check","robot","Total 12 and 13",1)["agents"][0]["id"]
        always_on.run(job)
        always_on.run(job)
        assert len(always_on.turns(workspace,job)["rows"]) == 1
        assert not always_on.change(workspace,job,"delete")["agents"]


for site in ("muster.localhost","operations.localhost"):
    frappe.init(site=site)
    try:
        frappe.connect()
        assert (frappe.conf.db_host=="127.0.0.1" and frappe.conf.db_port==55468) or str(frappe.conf.db_socket).endswith("/pg-bench/run/maria.sock")
        check()
        print(site, "PASS delegation, independent review, return, synthesis, scheduled delivery and cleanup")
    finally:
        if frappe.db:
            frappe.db.rollback()
        frappe.destroy()
