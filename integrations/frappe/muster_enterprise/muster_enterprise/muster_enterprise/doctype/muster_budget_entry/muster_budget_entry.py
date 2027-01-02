import frappe
from frappe.model.document import Document


def on_doctype_update():
    # The reserve check sums one person's lane for one day, and one workspace's month.
    frappe.db.add_index("Muster Budget Entry", ["employee", "day", "lane"])
    frappe.db.add_index("Muster Budget Entry", ["workspace", "month"])


class MusterBudgetEntry(Document):
    pass
