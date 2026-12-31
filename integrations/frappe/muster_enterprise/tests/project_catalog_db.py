"""Disposable-site integration checks. Auth fixtures are isolated, storage and controllers are real."""
import uuid
from unittest.mock import patch
import frappe
from muster_enterprise import api,projects

for site in ("muster.localhost","operations.localhost"):
    frappe.init(site=site)
    try:
        frappe.connect()
        assert (frappe.conf.db_host=="127.0.0.1" and frappe.conf.db_port==55468) or str(frappe.conf.db_socket).endswith("/pg-bench/run/maria.sock")
        workspace=frappe.db.get_value("Muster Workspace",{},"name")
        assert workspace
        row=frappe._dict(name=workspace,allow_projects=1,allow_project_creation=1)
        user=frappe.session.user
        fixture=frappe._dict(site_id="fixture")
        nonce=str(uuid.uuid4())
        with patch.object(api,"workspaces",return_value=[row]),patch.object(api,"member",return_value=(fixture,user)):
            def make(audience):
                return projects.create(workspace,"Synthetic "+audience,audience,nonce+audience,'["Inspect", "Verify"]')["rows"][0]["id"]
            own=make("private")
            shared=make("workspace")
            assert own==make("private")
            assert len(projects.board(workspace,project=own)["rows"])==3
            items=projects.catalog(workspace)["rows"]
            assert {own,shared}.issubset({p["id"] for p in items})
            with patch.object(api,"member",return_value=(fixture,"other@example.invalid")):
                assert own not in {p["id"] for p in projects.catalog(workspace)["rows"]}
                assert projects.board(workspace,project=shared)["rows"][0]["id"]==shared
                try:projects.board(workspace,project=own)
                except frappe.PermissionError:pass
                else:raise AssertionError("private project exposed")
            from muster_enterprise import drafts
            row.allow_drafts=1
            with patch.object(api,"access",return_value=(fixture,user,row)):
                head=drafts.save(workspace,"report","Scope","","Before","",project=own)["rows"][0]
                assert head["id"] in {d["id"] for d in drafts.list_drafts(workspace,own)["rows"]}
                assert head["id"] not in {d["id"] for d in drafts.list_drafts(workspace,shared)["rows"]}
                try:drafts.save(workspace,"report","Scope","","After","",head["id"],head["base"],shared)
                except frappe.PermissionError:pass
                else:raise AssertionError("wrong project accepted edit")
            row.allow_project_creation=0
            try:make("workspace")
            except frappe.PermissionError:pass
            else:raise AssertionError("creation disabled")
            print(site,"PASS project creation, retry, starter tasks, access boundaries and disabled policy")
    finally:
        if frappe.db:frappe.db.rollback()
        frappe.destroy()
