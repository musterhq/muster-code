"""A workspace message opens a durable assignment. Only the worker may claim or complete it."""
import re
import frappe
from muster_enterprise import api, projects, project_delegation as work

REQUEST = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def _enabled(workspace, lock=False):
    if not work.enabled():
        api.deny()
    flags = frappe.db.get_value("Muster Workspace", workspace, ["team_configured", "team_assignments"],
                                as_dict=True, for_update=lock)
    if not flags or not flags.team_configured or not flags.team_assignments:
        api.deny()


def available(workspace, team, visible, project=""):
    try:
        _enabled(workspace)
        user = frappe.session.user
        row = work._live(user, workspace, project)
        work._lead({m["id"]: m for m in team})
        for task in visible:
            try:
                work._task(row, user, task)
                return True
            except frappe.PermissionError:
                frappe.clear_last_message()
    except (frappe.PermissionError, frappe.ValidationError):
        frappe.clear_last_message()
    return False


def submit(workspace, task, body, request_id, recipient="", project=""):
    from muster_enterprise import project_room
    if (not all(isinstance(x, str) for x in (workspace, task, body, recipient, request_id, project))
            or not workspace or len(workspace) > 140 or len(project) > 140 or not task or len(task) > 140
            or not REQUEST.fullmatch(request_id) or not 1 <= len(body.strip()) <= 1500
            or (recipient and not project_room.SLUG.fullmatch(recipient))):
        api.deny()
    from muster_enterprise import implementation_room as impl
    with impl.selected(workspace):
        return _submit(workspace, task, body, request_id, recipient, project)


def _submit(workspace, task, body, request_id, recipient, project=""):
    from muster_enterprise import project_room, implementation_room as impl
    if frappe.session.user == "Guest" or (frappe.session.user == "Administrator" and not project):
        api.deny()
    try:
        projects.scope(workspace, project)
    except frappe.PermissionError:
        if project or not impl.bound(workspace):
            raise
        api.member()
        frappe.clear_last_message()
        visible = impl.tasks(workspace)
    else:
        visible = projects.board(workspace, project=project)["rows"][1:]
    _enabled(workspace, lock=True)
    if task not in {row["id"] for row in visible}:
        api.deny()
    message = ("@" + recipient + " " if recipient else "") + body.strip()
    from muster_enterprise import project_worker
    ticket = work._open(frappe.session.user, workspace, task, message, request_id=request_id, project=project)
    project_worker.submit(ticket["name"])
    return project_room.room(workspace, project)
