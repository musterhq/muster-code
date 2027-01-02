"""Composite indexes for the scheduler and budget queries. Created on install and on every migrate.

- ``Muster Delegated Work``: project_worker.dispatch filters on state and orders by modified;
  project_delegation._capacity locks rows by workspace, state and lease expiry (an unindexed
  ``SELECT ... FOR UPDATE`` on MariaDB/InnoDB locks every row it scans); children are read by
  employee and parent.
- The usage ledgers: agent.consumed_units sums units by owner, workspace and day on every check.

``frappe.db.add_index`` is idempotent on both PostgreSQL and MariaDB.
"""
import frappe

INDEXES = {
    "Muster Delegated Work": (("state", "modified"), ("workspace", "state", "lease_expires"),
                              ("employee", "parent_work")),
    "Muster Message": (("owner", "workspace", "sent_day"),),
    "Muster Project Message": (("owner", "workspace", "sent_day"),),
    "Muster Native Run": (("owner", "workspace", "sent_day"),),
    "Muster Resident Turn": (("owner", "workspace", "sent_day"),),
    "Muster Computer Usage": (("owner", "workspace", "sent_day"),),
}


def name(doctype, fields):
    """Unique per database: PostgreSQL index names share one namespace per schema (MariaDB's are per table)."""
    return "_".join(["muster", doctype.lower().replace(" ", "_").removeprefix("muster_"), *fields])[:63]


def ensure():
    for doctype, indexes in INDEXES.items():
        if not frappe.db.table_exists(doctype):
            continue
        for fields in indexes:
            frappe.db.add_index(doctype, list(fields), index_name=name(doctype, fields))
