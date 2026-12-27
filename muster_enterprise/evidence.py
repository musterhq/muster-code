"""Connections return display data. Never dispatch a search result into chat or a tool."""
import json
import re

import frappe

CONTROLS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]")
MARKERS = re.compile(r"<\|[^<>\n]{1,64}\|>|</?\s*(?:system|assistant|developer|user|tool)\s*>|\[/?INST\]|<</?SYS>>",re.I)


def text(value, limit=300):
    if not isinstance(value, str):
        return ""
    result = CONTROLS.sub("",value.replace("\r\n","\n")[:limit * 4])
    for _ in range(4):
        result = MARKERS.sub("",result)
    return result.strip()[:limit]


def reference(source, value):
    return json.dumps({"source":source, "untrusted_text":text(value,4000)},ensure_ascii=False)


def mapping(site, row):
    from muster_enterprise.site_records import eligible, project_key, visible
    from frappe.model import get_permitted_fields
    kind = site.whatsapp_type
    if not (site.allow_whatsapp and row.allow_whatsapp and row.erp_project and row.whatsapp_groups
            and eligible(kind) and frappe.has_permission(kind,"read") and frappe.has_permission("Project","read")
            and frappe.get_list("Project",filters={"name":row.erp_project},limit_page_length=1)):
        return None
    meta = frappe.get_meta(kind)
    keys = (site.whatsapp_group_field,site.whatsapp_text_field)
    permitted = set(get_permitted_fields(kind, permission_type="read", ignore_virtual=True))
    if len(set(keys)) != 2 or not set(keys) <= permitted:
        return None
    for key in keys:
        field = meta.get_field(key)
        if not field or not visible(field) or field.fieldtype not in ("Data","Small Text","Text","Long Text","Link"):
            return None
    return kind, project_key(meta), *keys


def messages(site, user, row, query):
    from muster_enterprise import api
    target = mapping(site,row)
    if not target or not isinstance(query,str) or not 0 < len(query.strip()) <= 200:
        api.deny()
    kind, project, group, body = target
    groups = {g.strip() for g in row.whatsapp_groups.splitlines() if g.strip()}
    if not groups or len(groups)>100:
        api.deny()
    where = {project:row.erp_project}
    if row.erp_company and frappe.get_meta(kind).has_field("company"):
        where["company"] = row.erp_company
    matches = frappe.get_list(kind,filters={**where,group:["in",sorted(groups)],"docstatus":["!=",2]},
                              fields=["name"],order_by="modified desc",limit_page_length=100)
    rows = []
    for match in matches:
        doc = frappe.get_doc(kind,match["name"])
        if not doc.has_permission("read") or doc.docstatus==2 or any(doc.get(k)!=v for k,v in where.items()):
            continue
        doc.apply_fieldlevel_read_permissions()
        if doc.get(group) not in groups:
            continue
        snippet = text(doc.get(body),500)
        if snippet and (query.strip()=="*" or query.strip().casefold() in snippet.casefold()):
            rows.append(dict(title=text(doc.get(group)),detail=snippet,url=""))
            if len(rows)==10:
                break
    # Do not release a response after a concurrent scope or mapping change.
    frappe.db.rollback()
    fresh = next((w for w in api.workspaces(user) if w.name==row.name), None)
    if (frappe.session.user!=user or not fresh or not fresh.allow_whatsapp or
        any(getattr(fresh,k)!=getattr(row,k) for k in ("whatsapp_groups","erp_project","erp_company")) or
        mapping(api.settings(),fresh)!=target):
        api.deny()
    return rows
