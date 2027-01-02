"""Token and cost budgets (#1338): convert limits and carry today's byte-based charges into the new ledger.

- Old rows stay readable. Muster Message, Resident Turn, Native Run, Computer Usage and Project Message
  keep their ``units`` exactly as written; nothing is rewritten, so receipts and history read the same.
- Limits convert at budget.LEGACY_UNITS_PER_TOKEN legacy units per token. The ratio is 1: a legacy unit
  was a UTF-8 byte (or, for direct chat, already a provider token), and a token is at least one byte, so
  no limit shrinks and no past charge is undercounted.
- Today's legacy charges become one "Legacy" Chat entry per person and workspace, so the day the upgrade
  runs keeps its spend. Background work starts with its own empty allowance. Legacy entries have no cost.
"""
import math

import frappe

from muster_enterprise import budget

LEGACY_KINDS = ("Muster Message", "Muster Resident Turn", "Muster Native Run", "Muster Computer Usage",
                "Muster Project Message")
LIMITS = (("Muster Workspace", "daily_budget"), ("Muster Workspace", "flow_native_budget"),
          ("Muster Restriction", "daily_limit"))


def convert(units):
    """Legacy units to tokens, rounded up. None (inherit) stays None."""
    if units is None:
        return None
    return math.ceil(int(units) / budget.LEGACY_UNITS_PER_TOKEN)


def execute():
    _limits()
    _today()


def _limits():
    if budget.LEGACY_UNITS_PER_TOKEN == 1:
        return  # One to one: every stored limit already means the same number of tokens.
    site = frappe.get_single("Muster Settings")
    if site.daily_limit:
        frappe.db.set_single_value("Muster Settings", "daily_limit", convert(site.daily_limit))
    for doctype, field in LIMITS:
        if not frappe.db.table_exists(doctype):
            continue
        for row in frappe.get_all(doctype, filters={field: ["is", "set"]}, fields=["name", field]):
            if row[field] not in (None, -1):
                frappe.db.set_value(doctype, row["name"], field, convert(row[field]), update_modified=False)


def _today():
    day = budget.today()
    if frappe.db.exists(budget.LEDGER, {"state": "Legacy", "day": day}):
        return  # Already carried over.
    totals = {}
    for kind in LEGACY_KINDS:
        if not frappe.db.table_exists(kind):
            continue
        filters = {"sent_day": day, "units": [">", 0]}
        if kind == "Muster Message":
            filters["visibility"] = ["in", ["Agent", "Team"]]
        # The same rows, keyed the same way, as the old consumed_units sum.
        for row in frappe.get_all(kind, filters=filters, fields=["owner", "workspace", "units"]):
            who = row.get("owner")
            if who and row.get("workspace"):
                totals[(who, row["workspace"])] = totals.get((who, row["workspace"]), 0) + int(row["units"] or 0)
    for (user, workspace), units in sorted(totals.items()):
        tokens = convert(units)
        frappe.get_doc(dict(doctype=budget.LEDGER, employee=user, workspace=workspace, lane=budget.CHAT, day=day,
                            month=day[:7], state="Legacy", source="before token budgets", input_tokens=tokens,
                            output_tokens=0, tokens=tokens, cost=0, priced=0)).insert(ignore_permissions=True)
