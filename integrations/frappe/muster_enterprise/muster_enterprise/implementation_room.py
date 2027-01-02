"""Implementation tasks stay owned by the installed Flow app, including its access rules."""
import uuid
from contextlib import contextmanager
from contextvars import ContextVar

import frappe
from muster_enterprise.config import has as has_setting
from muster_enterprise import api, flow_bridge

TOOL = flow_bridge.APP + "__get_tasks"
_selected = ContextVar("muster_assignment_scope", default=None)


def context(workspace):
    user = frappe.session.user
    ctx = flow_bridge._authorized(api.settings(), user, workspace)
    row = ctx[2]
    if not (row.allow_projects and row.flow_enabled and row.flow_project and not getattr(row,"erp_project",None)
            and api.agent_available(row) and getattr(row,"team_configured",False)):
        api.deny()
    return ctx


def tasks(workspace):
    ctx = context(workspace)
    page = flow_bridge._execute(ctx, TOOL, {}, str(uuid.uuid4()))
    if not isinstance(page,dict) or not isinstance(page.get("tasks"),list) or len(page["tasks"]) > 2000:
        api.deny()
    return [dict(id=t["name"],title=str(t.get("title") or "")[:140],status=str(t.get("status") or "")[:64])
            for t in page["tasks"] if isinstance(t,dict) and isinstance(t.get("name"),str) and t["name"]]


def task(row, ident):
    current = context(row.name)[2]
    if current.flow_project != row.flow_project:
        api.deny()
    found = next((item for item in tasks(row.name) if item["id"] == ident), None)
    if not found or found["status"] in ("Done", "Cancelled"):
        api.deny()
    return dict(subject=found["title"], status=found["status"])


def opted_in(workspace):
    if not workspace or has_setting("muster_project_delegation"):
        return False
    return bool(frappe.db.exists("Muster Workspace",dict(name=workspace, enabled=1, team_configured=1,
        team_assignments=1, team_background=1, allow_agent=1, allow_projects=1)))


@contextmanager
def selected(workspace):
    token = _selected.set(workspace if opted_in(workspace) else None)
    try:
        yield
    finally:
        _selected.reset(token)


def configuration():
    workspace = _selected.get()
    if not opted_in(workspace):
        return None
    # Work planning and independent review only. No generic tools or record writes.
    return dict(enabled=True, automatic=True, max_fanout=2, max_depth=2,
                role_tools={"lead":["delegate"],"reviewer":["review"]})


def bound(workspace):
    return isinstance(frappe.db.get_value("Muster Workspace", workspace, "flow_project"), str)
