"""What each agent did on delegated work, when, and how that work stands now. Metadata only, no message text."""
import frappe

from muster_enterprise import oversight


def execute(filters=None):
    columns = [
        dict(fieldname="at", label="When", fieldtype="Datetime", width=160),
        dict(fieldname="agent", label="Agent", fieldtype="Data", width=170),
        dict(fieldname="what", label="What happened", fieldtype="Data", width=150),
        dict(fieldname="outcome", label="Work now", fieldtype="Data", width=130),
        dict(fieldname="person", label="For", fieldtype="Link", options="User", width=180),
        dict(fieldname="project", label="Project", fieldtype="Data", width=130),
        dict(fieldname="task", label="Task", fieldtype="Data", width=120),
        dict(fieldname="step", label="Step", fieldtype="Int", width=60),
        dict(fieldname="work", label="Work ID", fieldtype="Data", width=120),
    ]
    return columns, oversight.activity_report(frappe._dict(filters or {}), frappe.session.user)
