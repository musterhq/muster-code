"""Stuck and held delegated work across projects, with a plain reason, age, owner and controls. Metadata only."""
import frappe

from muster_enterprise import oversight


def execute(filters=None):
    columns = [
        dict(fieldname="status", label="Status", fieldtype="Data", width=100),
        dict(fieldname="reason", label="Why", fieldtype="Data", width=340),
        dict(fieldname="age", label="Waiting", fieldtype="Data", width=90),
        dict(fieldname="owner", label="Owner", fieldtype="Link", options="User", width=180),
        dict(fieldname="agent", label="Agent", fieldtype="Data", width=150),
        dict(fieldname="project", label="Project", fieldtype="Data", width=130),
        dict(fieldname="task", label="Task", fieldtype="Data", width=120),
        dict(fieldname="since", label="Since", fieldtype="Datetime", width=150),
        dict(fieldname="actions", label="Actions", fieldtype="Data", width=230),
        dict(fieldname="work", label="Work ID", fieldtype="Data", width=120),
    ]
    rows = oversight.attention_report(frappe._dict(filters or {}), frappe.session.user)
    for row in rows:
        row["actions"] = ""  # Drawn by the report script from ``kind`` and ``work``.
    return columns, rows
