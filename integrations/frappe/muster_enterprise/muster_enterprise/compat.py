"""The few places where Frappe v15 and v16 differ for this app, and whether Frappe Flow is present.

Frappe Flow ships inside Frappe v16. A v15 site has no Flow code and no Flow tables, so every Flow
feature checks `flow_installed()` first and stays hidden, with FLOW_NOTE shown to administrators.
See COMPAT.md in the repository root for the full list and where each difference is used.
"""
import contextlib
import importlib
import inspect

import frappe

FLOW_NOTE = "Available when Frappe Flow is installed."


def flow_installed():
    """True when this Frappe ships Flow and the site has its tables. Cached for the request."""
    cached = getattr(frappe.local, "muster_flow_installed", None)
    if isinstance(cached, bool):
        return cached
    try:
        importlib.import_module("frappe.flow")  # v16 core only
        present = bool(frappe.db.exists("DocType", "Flow Model"))
    except ImportError:
        present = False
    try:
        frappe.local.muster_flow_installed = present
    except Exception:  # outside a site context there is nothing to cache on
        pass
    return present


def _takes_local_flag():
    try:
        params = inspect.signature(frappe.cache.get_value).parameters
    except (TypeError, ValueError):
        return True
    return "use_local_cache" in params or any(p.kind is p.VAR_KEYWORD for p in params.values())


def shared_value(key):
    """Read a Redis cache value that another worker may have changed during this request.

    v16 takes use_local_cache=False. v15 has no such flag and keeps a per-request copy, so drop
    that copy and read with expires=True, which also stops v15 from storing a new one."""
    if _takes_local_flag():
        return frappe.cache.get_value(key, use_local_cache=False)  # frappe-api: v16 only
    frappe.local.cache.pop(frappe.cache.make_key(key), None)
    return frappe.cache.get_value(key, expires=True)


def read_only():
    """A read-only database transaction on v16. v15 has no such guard, so the block runs as is;
    its only caller is a Flow path, and Flow exists only on v16."""
    guard = getattr(frappe.db, "read_only", None)
    return guard() if callable(guard) else contextlib.nullcontext()


def boot(bootinfo):
    """boot_session hook: Desk forms hide Flow settings on a site without Flow."""
    bootinfo.muster_flow_installed = flow_installed()


def public_client(client):
    """Whether an OAuth Client is public (no client secret).

    v16 records this as token_endpoint_auth_method "None". v15 has no such field, and its token endpoint
    identifies the client by client_id alone without checking a secret, so every v15 client is public."""
    check = getattr(client, "is_public_client", None)
    return check() if callable(check) else True


# Link fields that point at a Flow doctype. Frappe refuses to open a form whose Link names a missing
# doctype ("Field ... is referring to non-existing doctype"), so a site without Flow shows them as text.
FLOW_LINKS = (("Muster Workspace", "flow_agent"),)


def sync_flow_links():
    """after_install and after_migrate: Property Setters that turn FLOW_LINKS into Data without Flow,
    removed again once Flow is present (for example after an upgrade to v16)."""
    from frappe.custom.doctype.property_setter.property_setter import make_property_setter
    present = flow_installed()
    for doctype, field in FLOW_LINKS:
        changed = False
        for prop, value in (("fieldtype", "Data"), ("options", "")):
            name = frappe.db.get_value("Property Setter", {"doc_type": doctype, "field_name": field, "property": prop})
            if present and name:
                frappe.delete_doc("Property Setter", name, ignore_permissions=True)
                changed = True
            elif not present and not name:
                make_property_setter(doctype, field, prop, value, "Select" if prop == "fieldtype" else "Text",
                                     validate_fields_for_doctype=False)
                changed = True
        if changed:
            frappe.clear_cache(doctype=doctype)


def add_unique(doctype, fields, constraint_name):
    """frappe.db.add_unique, with column names quoted on v15 PostgreSQL.

    v15's PostgreSQL version joins the names into the statement as they are, so a reserved word such as
    `user` is a syntax error there. v16 and MariaDB quote them themselves."""
    if frappe.db.db_type == "postgres" and int(str(frappe.__version__).split(".")[0]) < 16:
        fields = [f'"{field}"' for field in fields]
    frappe.db.add_unique(doctype, fields, constraint_name)
