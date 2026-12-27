"""Private annotations. Only the current employee can open the bound draft."""

import re

import frappe

from muster_enterprise import api, documents

DOCTYPE = "Muster Annotation"
ANCHOR = re.compile(r"Document|(?:Page|Row|Slide) [1-9][0-9]{0,6}|Cell [A-Z]{1,3}[1-9][0-9]{0,6}")


def _scope(workspace, document):
    site, user, row = api.access(workspace, "Orders")
    if not row.allow_annotations:
        api.deny()
    # Recheck the signed draft, including the source order's current revision,
    # read permission and field masking. Reopening an unchanged draft issues a
    # new token but still yields the same scoped revision key.
    current, snapshot = documents._open(workspace, document)
    if current.site_id != site.site_id:
        api.deny()
    key = documents._digest([site.site_id, user, workspace, documents._digest(snapshot)])
    return site.site_id, dict(owner=user, workspace=workspace, revision_key=key)


def _list(site_id, scope):
    rows = frappe.get_all(DOCTYPE, filters=scope,
                          fields=["name", "anchor", "body", "document_format", "creation"],
                          order_by="creation asc, name asc")
    return dict(site_id=site_id, rows=[
        dict(id=row.name, anchor=row.anchor, body=row.body, format=row.document_format,
             creation=str(row.creation)) for row in rows
    ])


def annotations(workspace, document):
    return _list(*_scope(workspace, document))


def annotate(workspace, document, anchor, body, format):
    site_id, scope = _scope(workspace, document)
    if (format not in ("pdf", "xlsx", "docx", "pptx") or not isinstance(anchor, str) or not ANCHOR.fullmatch(anchor)
            or not isinstance(body, str) or not body.strip() or len(body) > 1000 or "\x00" in body):
        frappe.throw("Choose a document location and write a note of up to 1,000 characters.", frappe.PermissionError)
    # Frappe assigns the owner from the authenticated session. No content or
    # token is copied to the order, generated files, conversations or memory.
    frappe.get_doc(dict(doctype=DOCTYPE, workspace=workspace, revision_key=scope["revision_key"],
                        anchor=anchor, body=body.strip(), document_format=format)).insert(ignore_permissions=True)
    return _list(site_id, scope)


def delete_annotation(workspace, document, note):
    site_id, scope = _scope(workspace, document)
    if not isinstance(note, str) or not note or len(note) > 140:
        api.deny()
    name = frappe.db.get_value(DOCTYPE, dict(scope, name=note), "name", for_update=True)
    if not name:
        api.deny()
    frappe.delete_doc(DOCTYPE, name, ignore_permissions=True, delete_permanently=True)
    return _list(site_id, scope)
