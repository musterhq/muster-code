"""Private file annotations. Each write replaces one version using optimistic concurrency."""
import json
import math
import re
import uuid

import frappe
from muster_enterprise import api, policy

DOCTYPE = "Muster File Review"


def check(condition):
    if not condition:
        api.deny()


def clean(value, limit):
    return isinstance(value, str) and 0 < len(value) <= limit and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", value)


def validate(raw):
    check(clean(raw, 64000))
    items = json.loads(raw)
    check(isinstance(items, list) and len(items) <= 100)
    ids = set()
    for item in items:
        check(isinstance(item, dict) and set(item) == {"surface", "which", "body", "label", "id", "rect"})
        check(clean(item["body"], 1000) and item["body"].strip())
        check(clean(item["label"], 256) and clean(item["surface"], 512))
        check(type(item["which"]) is int and 0 <= item["which"] <= 1000000)
        key = item["id"]
        check(type(key) is int and 0 < key < 2**31 and key not in ids)
        ids.add(key)
        rect = item["rect"]
        check(isinstance(rect, dict) and set(rect) == {"left", "top", "width", "height"})
        check(all(type(v) in (int, float) and 0 <= v <= 1 and math.isfinite(v) for v in rect.values()))
        check(rect["left"] + rect["width"] <= 1.000001 and rect["top"] + rect["height"] <= 1.000001)
    return json.dumps(items, ensure_ascii=False, separators=(",", ":"))


def scope(workspace, kind, reference, revision):
    check(clean(reference, 2048) and isinstance(revision, str) and len(revision) <= 140)
    if kind == "draft":
        from muster_enterprise import drafts
        site, rev = drafts._revision(workspace, reference, revision)
        user = frappe.session.user
        key = [rev.draft, rev.name]
    elif kind == "document":
        from muster_enterprise import notes
        site_id, binding = notes._scope(workspace, reference)
        return site_id, binding["owner"], binding["revision_key"]
    elif kind == "plan":
        from muster_enterprise import drawings
        args = json.loads(reference)
        check(isinstance(args, list) and len(args) == 4 and all(clean(x, 140) for x in args))
        doctype, record, attachment, page = args
        site, user = drawings._context(workspace, doctype, record)
        f = frappe.get_doc("File", attachment)
        check(drawings.eligible(f, doctype, record) and page.isdigit() and 1 <= int(page) <= 5000)
        import hashlib
        check(hashlib.sha256(f.get_content()).hexdigest() == revision)
        key = [doctype, record, attachment, int(page), revision]
    else:
        check(kind in ("upload", "cad") and re.fullmatch("[a-f0-9]{64}", reference))
        site, user, row = api.access(workspace, "Agent" if kind == "upload" else "Drawings")
        if kind == "upload":
            check(row.allow_context_files and row.allow_agent and row.agent_profile)
        else:
            check(row.allow_drawings)
        key = [reference]
    return site.site_id, user, policy.request_key(site.site_id, user, workspace, "file-review", [kind, key])


def review(workspace, kind, reference, revision="", base="", pins=None):
    site_id, owner, key = scope(workspace, kind, reference, revision)
    filters = dict(workspace=workspace, owner=owner, review_key=key)
    current = frappe.db.get_value(DOCTYPE, filters, ["name", "pins", "version_id"],
                                  as_dict=True, for_update=pins is not None)
    version = current.version_id if current else ""
    data = current.pins if current else "[]"
    if pins is not None:
        if base != version:
            frappe.throw("A newer review exists. Reopen the file before saving.")
        data = validate(pins)
        version = uuid.uuid4().hex
        fields = dict(pins=data, version_id=version)
        if current:
            frappe.db.set_value(DOCTYPE, current.name, fields)
        else:
            frappe.get_doc(dict(doctype=DOCTYPE, **filters, **fields)).insert(ignore_permissions=True)
    return dict(site_id=site_id, rows=[dict(base=version, pins=data)])
