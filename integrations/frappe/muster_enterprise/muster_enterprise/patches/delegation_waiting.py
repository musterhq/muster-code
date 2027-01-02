"""Move parents that wait on delegated parts into the ``waiting`` state, so the reconcile tick skips them."""
import frappe

WORK = "Muster Delegated Work"
SETTLED = ("handed_back", "cancelled")


def execute():
    if not frappe.db.table_exists(WORK):
        return
    parents = set(frappe.get_all(WORK, filters={"parent_work": ["is", "set"], "state": ["not in", list(SETTLED)]},
                                 pluck="parent_work"))
    for name in frappe.get_all(WORK, filters={"state": "open", "name": ["in", list(parents) or [""]]}, pluck="name"):
        frappe.db.set_value(WORK, name, "state", "waiting", update_modified=False)
