"""Muster Settings › What agents may do: Muster's own agent tools, each with an on/off switch and allowed roles.

These are the tools Muster ships itself, so they work on every site, with or without Frappe Flow. A rule can
only take a tool away. It never adds a capability that the site, the workspace or a personal limit withholds.
Writes stay proposals that the employee approves through the same review as before.
On a site with Frappe Flow (v16), the reviewed Flow tools are listed beside them (see flow_tools).
"""
import frappe

from muster_enterprise import compat

# Tool, what it does, and the workspace grants it covers. Text grants are cleared, the rest set to 0.
TOOLS = (
    ("Read ERP records", "Look up records the employee can already open in Desk.", ("allow_records", "allow_drawings")),
    ("Propose record updates", "Suggest changes to records. The employee approves each change before it is saved.",
     ("native_edits", "self_service_kinds")),
    ("Drafts and documents", "Write drafts, reports and files for the employee to review.",
     ("allow_drafts", "allow_documents", "allow_annotations")),
    ("Project evidence and drawings", "Check a project's records and attached drawings.", ("allow_drawings",)),
    ("Inbox and tasks", "Read the employee's Muster inbox and turn an item into a task for review.",
     ("allow_inbox", "allow_task_wake", "allow_event_watch")),
    ("Mail", "Search and draft mail in the employee's connected mailbox.", ("allow_email", "allow_outlook", "allow_gmail")),
    ("Browser", "Open approved websites in a browser the employee can watch.", ("allow_browser",)),
    ("Connected services", "Drive, Mattermost, Google Chat, WhatsApp, Atlassian, GitHub and Autodesk, where connected.",
     ("allow_drive", "allow_mattermost", "allow_mattermost_mentions", "allow_gchat", "allow_whatsapp",
      "allow_atlassian", "allow_github", "allow_autodesk")),
    ("Scheduled work", "Run the employee's saved schedules and automatic orders.", ("allow_routines",)),
)
TEXT = {"native_edits", "self_service_kinds"}
NAMES = tuple(name for name, _, _ in TOOLS)


def _roles(rule):
    return {line.strip() for line in (getattr(rule, "roles", None) or "").splitlines() if line.strip()}


def missing(rows):
    """Tools without a row, in display order."""
    present = {row.get("tool") for row in rows}
    return [(name, what) for name, what, _ in TOOLS if name not in present]


def validate(settings):
    """Muster Settings.validate: known tools once each, and existing roles. A tool without a row stays on."""
    seen = set()
    for row in getattr(settings, "agent_tools", None) or []:
        if row.tool not in NAMES or row.tool in seen:
            frappe.throw(f"Row {row.idx}: choose each Muster tool once. Reload to restore the list.")
        seen.add(row.tool)
        row.what = next(what for name, what, _ in TOOLS if name == row.tool)
        unknown = sorted(role for role in _roles(row) if not frappe.db.exists("Role", role))
        if unknown:
            frappe.throw(f"{row.tool}: no role named {', '.join(unknown)}.")


def seed():
    """after_install and after_migrate: add any tool without a row, switched on for everyone, as before."""
    rows = frappe.get_all("Muster Agent Tool", filters={"parent": "Muster Settings", "parentfield": "agent_tools"},
                          fields=["tool", "idx"])
    last = max([row.idx or 0 for row in rows], default=0)
    for offset, (name, what) in enumerate(missing(rows), start=1):
        # Insert the rows alone: saving the whole Settings record would rerun unrelated checks during a migrate.
        frappe.get_doc({"doctype": "Muster Agent Tool", "parent": "Muster Settings", "parenttype": "Muster Settings",
                        "parentfield": "agent_tools", "idx": last + offset, "tool": name, "what": what,
                        "enabled": 1}).db_insert()


def restrict(row, site, user):
    """Take away each tool that is off, or whose allowed roles the employee lacks, from one workspace row."""
    held = None
    for rule in getattr(site, "agent_tools", None) or []:
        flags = next((flags for name, _, flags in TOOLS if name == getattr(rule, "tool", None)), None)
        if flags is None:
            continue
        allowed = _roles(rule)
        enabled = getattr(rule, "enabled", 0)
        if enabled and allowed and held is None:
            held = set(frappe.get_roles(user) or [])
        if not enabled or (allowed and not allowed & held):
            for flag in flags:
                setattr(row, flag, "" if flag in TEXT else 0)
            if "allow_routines" in flags:
                row.resident_limit = 0


@frappe.whitelist(methods=["GET"])
def flow_tools():
    """Desk: the reviewed Frappe Flow tools shown beside Muster's own. Names only."""
    frappe.only_for("System Manager")
    if not compat.flow_installed():
        return dict(installed=False, note=compat.FLOW_NOTE, tools=[])
    tools = frappe.get_all("Flow Tool", filters={"enabled": 1}, pluck="name", order_by="name asc", limit_page_length=200)
    return dict(installed=True, note="", tools=tools)
