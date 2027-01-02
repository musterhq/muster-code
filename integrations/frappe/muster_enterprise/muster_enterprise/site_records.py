"""Site-defined record types. Metadata helps present a form, never grants access."""
import json

import frappe

DISPLAY = frozenset(("Data", "Select", "Small Text", "Text", "Long Text", "Date", "Datetime", "Time", "Int",
                     "Currency", "Percent", "Float", "Check", "Link", "Duration"))
ORIGINS = ("source_system", "custom_source_system", "origin_system", "custom_origin_system")
PROTECTED = {"name", "company", "project", "status", "docstatus", "owner", "workflow_state",
             "amended_from", "modified", "modified_by", "creation", *ORIGINS}


def project_key(meta):
    """Never guess between multiple nonstandard project links."""
    fields = [f.fieldname for f in meta.fields if f.fieldtype == "Link" and f.options == "Project"
              and not f.is_virtual]
    return "project" if "project" in fields else fields[0] if len(fields) == 1 else None


def employee_key(meta, chosen=None):
    """Explicit mapping only. Never guess between several Employee links."""
    fields = [f.fieldname for f in meta.fields if f.fieldtype == "Link" and f.options == "Employee"
              and not f.is_virtual]
    if chosen:
        return chosen if chosen in fields else None
    return fields[0] if len(fields) == 1 else None


def self_kinds(row):
    """Opt-in self-service types: one 'DocType' or 'DocType: employee field' per line. Default deny."""
    result = {}
    for line in (getattr(row, "self_service_kinds", None) or "").splitlines():
        kind, _, key = line.partition(":")
        kind, key = kind.strip(), key.strip()
        if kind:
            result[kind] = key or None
    return result


def self_eligible(kind, chosen=None):
    if (not isinstance(kind, str) or not kind or kind.startswith("Muster ") or kind == "Employee"
            or not frappe.db.exists("DocType", kind) or not frappe.db.exists("DocType", "Employee")):
        return False
    meta = frappe.get_meta(kind)
    return bool(not (meta.istable or meta.issingle or meta.is_virtual) and employee_key(meta, chosen))


def own_employee(row):
    """The signed-in user's single active Employee, read through Frappe permissions. Fail closed."""
    user = frappe.session.user
    if not user or user == "Guest" or not frappe.has_permission("Employee", "read"):
        return None
    found = frappe.get_list("Employee", filters={"user_id": user, "status": "Active"},
                            fields=["name", "company"], limit_page_length=2)
    if len(found) != 1 or not found[0].get("name") or not found[0].get("company"):
        return None
    if getattr(row, "erp_company", None) and found[0].get("company") != row.erp_company:
        return None
    return found[0]


def self_scope(row, kind):
    """Filters for the user's own records, or None. Never widens to a company or team query."""
    if not getattr(row, "allow_records", None):
        return None
    kinds = self_kinds(row)
    if kind not in kinds or not self_eligible(kind, kinds[kind]) or not frappe.has_permission(kind, "read"):
        return None
    employee = own_employee(row)
    if not employee:
        return None
    meta = frappe.get_meta(kind)
    filters = {employee_key(meta, kinds[kind]): employee.name}
    if meta.has_field("company"):
        filters["company"] = employee.company
    return filters


def eligible(kind):
    if not isinstance(kind,str) or not kind or kind.startswith("Muster ") or not frappe.db.exists("DocType", kind):
        return False
    meta = frappe.get_meta(kind)
    return bool(not (meta.istable or meta.issingle or meta.is_virtual) and project_key(meta))


def choices():
    """Admin only. Discover candidates without scanning every installed controller."""
    names = set(frappe.get_all("DocField", filters={"fieldtype": "Link", "options": "Project"},
                               pluck="parent"))
    names.update(frappe.get_all("Custom Field", filters={"fieldtype": "Link", "options": "Project"},
                                pluck="dt"))
    return sorted(name for name in names if eligible(name))


def visible(f):
    return (f.fieldtype in DISPLAY and not any((f.hidden, f.is_virtual, f.get("mask"), f.get("is_masked"),
            f.get("depends_on"), f.get("password"), f.get("options") in ("Password", "Attach", "Attach Image"))))


def fields(kind, defaults):
    from frappe.model import get_permitted_fields
    permitted = set(get_permitted_fields(kind, permission_type="read", ignore_virtual=True))
    meta = frappe.get_meta(kind)
    return [f.fieldname for f in meta.fields if f.fieldname in permitted and visible(f)
            and (not defaults or f.fieldname in defaults or f.get("is_custom_field")
                 or f.get("is_custom") or f.fieldname.startswith("custom_"))]


def title_key(kind, defaults):
    if defaults:
        return defaults[0]
    return frappe.get_meta(kind).title_field or "name"


def editable_candidates(meta):
    if not any(meta.has_field(k) for k in ORIGINS):
        return []
    return [f for f in meta.fields if f.fieldname not in PROTECTED and visible(f)
            and f.fieldtype in ("Select", "Data", "Small Text", "Date")
            and not (f.read_only or f.set_only_once or f.fetch_from or f.unique or f.get("is_dynamic")
                     or f.read_only_depends_on or f.mandatory_depends_on or f.get("is_auto_generated"))
            and (f.fieldtype == "Select" or not f.options)]


def config(row, key="native_edits"):
    try:
        data = json.loads(row.get(key) or "{}")
        return data if isinstance(data, dict) else {}
    except (ValueError, TypeError):
        return {}


def form(row, doc):
    from frappe.model import get_permitted_fields
    from frappe.model.workflow import get_workflow_name
    selected = config(row).get(doc.doctype)
    if row.get("chat_access")=="read-only" or not isinstance(selected, list) or not selected or doc.docstatus != 0:
        return []
    meta = frappe.get_meta(doc.doctype)
    origins = [str(doc.get(k) or "").strip().casefold() for k in ORIGINS if meta.has_field(k)]
    if (not origins or any(o not in ("native", "frappe", "erpnext") for o in origins)
            or "highrise" in doc.doctype.casefold()
            or any("highrise" in f.fieldname.lower() and doc.get(f.fieldname) for f in meta.fields)
            or get_workflow_name(doc.doctype)
            or frappe.db.exists("Client Script", {"dt": doc.doctype, "enabled": 1, "view": "Form"})
            or not doc.has_permission("write")):
        return []
    read = set(get_permitted_fields(doc.doctype, permission_type="read", ignore_virtual=True))
    write = set(get_permitted_fields(doc.doctype, permission_type="write", ignore_virtual=True))
    if any(meta.has_field(k) and k not in read for k in ORIGINS):
        return []
    return [dict(key=f.fieldname, label=frappe._(f.label), type=f.fieldtype, required=bool(f.reqd),
                 value=str(doc.get(f.fieldname) or ""), options=(f.options or "").splitlines(),
                 limit=min(f.length or (140 if f.fieldtype == "Data" else 2000), 2000))
            for f in editable_candidates(meta) if f.fieldname in selected and f.fieldname in read & write
            and len(str(doc.get(f.fieldname) or "")) <= 2000]


def update(row, kind, name, base, edits):
    from muster_enterprise import api, records
    if not getattr(frappe.local, "mcp_request", None):
        api.deny()
    if not isinstance(edits, str) or len(edits) > 16000:
        api.deny()
    try:
        patch = json.loads(edits)
    except ValueError:
        api.deny()
    if not isinstance(patch, dict) or not patch or not all(isinstance(v, str) for v in patch.values()):
        api.deny()
    doc = records.load(row, kind, name, lock=True)
    doc.check_permission("write")
    allowed = {f["key"]: f for f in form(row, doc)}
    if not patch.keys() <= allowed.keys():
        api.deny()
    if str(doc.modified) != base:
        return dict(outcome="stale", notice="Someone changed this record. Reopen it to compare your edits.")
    for key, value in patch.items():
        f = allowed[key]
        if f["required"] and not value.strip():
            return dict(outcome="review", notice=frappe._("Please fill in {0}.").format(f["label"]))
        if len(value) > f["limit"] or (value and f["type"] == "Select" and value not in f["options"]):
            return dict(outcome="review", notice=frappe._("Check {0} and try again.").format(f["label"]))
    try:
        doc.update(patch)
        doc.save()
        # Site hooks may change a record's scope. Recheck before acknowledging the save.
        checked = records.load(row, kind, name)
        if not form(row,checked):
            api.deny()
    except frappe.TimestampMismatchError:
        frappe.db.rollback()
        frappe.clear_messages()
        return dict(outcome="stale", notice="Someone changed this record. Reopen it to compare your edits.")
    except frappe.PermissionError:
        raise
    except frappe.ValidationError:
        # Never return internal script messages, document names or stack traces.
        frappe.db.rollback()
        frappe.clear_messages()
        hint = config(row, "edit_guidance").get(kind)
        if not isinstance(hint, str) or not hint.strip() or len(hint)>240:
            hint = "Check the details or finish in the company form."
        return dict(outcome="review", notice="Your changes weren’t saved. " + hint)
    return dict(outcome="saved", notice="Changes saved.", updated=str(doc.modified))
