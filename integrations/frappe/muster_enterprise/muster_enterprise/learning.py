"""Review and publication of workspace lessons. Only api.py exposes RPC methods."""

import hashlib
import json
import os
import re
import uuid
from functools import cache
from pathlib import Path
from urllib.parse import urlsplit

import frappe
from muster_enterprise.config import get as setting
from muster_enterprise import memory_config


LESSON = "Muster Lesson"
PUBLICATION = "Muster Publication"
TARGETS = ("Agent", "Workflow", "Project", "Company")
FIELDS = ["name", "workspace", "lesson", "revision", "lesson_version", "author", "audience",
          "review_group", "target", "body", "prior", "reason", "reviewer", "status", "is_current"]


def _require(condition):
    if not condition:
        frappe.throw("Lesson unavailable or changed. Refresh and try again.", frappe.PermissionError)


def _member(user, group):
    return bool(user and group and frappe.db.exists("User", {"name": user, "enabled": 1})
                and frappe.db.exists("User Group Member", {
                    "user": user, "parent": group, "parenttype": "User Group",
                    "parentfield": "user_group_members",
                }))


def _allowed(user, row):
    if not row.allow_learning or not row.reviewer_group or not _member(user, row.user_group):
        return False
    restrictions = frappe.get_all("Muster Restriction", filters={"workspace": row.name, "employee": user},
                                  fields=["disabled", "deny_memory"])
    return not any(rule.disabled or rule.deny_memory for rule in restrictions)


def _access(user, row):
    site = frappe.get_single("Muster Settings")
    _require(site.enabled and site.allow_learning and _allowed(user, row))
    return _member(user, row.reviewer_group)


def _hash(*parts):
    return hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()


def _revision(doc):
    # Bind the review token to every displayed value, including the prior text.
    return _hash(doc.workspace, doc.lesson, doc.lesson_version, doc.author, doc.audience,
                 doc.review_group, doc.target, doc.body, doc.prior or "", doc.reason)


def _matches(doc, row):
    return (doc.workspace == row.name and doc.audience == row.user_group
            and doc.review_group == row.reviewer_group and doc.target in TARGETS
            and doc.revision == _revision(doc))


def _current(row, lesson, base):
    _require(isinstance(lesson, str) and lesson and isinstance(base, str) and base)
    doc = frappe.db.get_value(LESSON, {"workspace": row.name, "lesson": lesson, "is_current": 1},
                              FIELDS, as_dict=True, for_update=True)
    _require(doc and doc.revision == base and _matches(doc, row))
    return doc


def _bank(workspace):
    site = frappe.get_single("Muster Settings")
    _require(site.site_id)
    return "muster-" + _hash(site.site_id, workspace)


def _marker(doc):
    # The controller keeps tombstones outside site and index backups. Missing
    # controller storage is an outage, never a newly empty revocation list.
    root = Path(setting("muster_hindsight_state") or "")
    if not root.is_absolute() or not root.is_dir():
        raise OSError("Missing publication state")
    return root / _hash(_bank(doc.workspace), doc.revision)


def _withdrawn(doc):
    try:
        _marker(doc).stat()
    except FileNotFoundError:
        return False
    return True


def _record_withdrawal(doc):
    marker = _marker(doc)
    marker.touch(mode=0o600, exist_ok=True)
    directory = os.open(marker.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def list_lessons(user, row):
    reviewer = _access(user, row)
    filters = {"workspace": row.name, "is_current": 1, "audience": row.user_group,
               "review_group": row.reviewer_group}
    if not reviewer:
        filters["author"] = user
    docs = frappe.get_all(LESSON, filters=filters, fields=FIELDS, order_by="modified desc",
                          limit_page_length=100)
    rows = []
    for doc in docs:
        if not _matches(doc, row):
            continue
        status = doc.status
        publication = "None"
        if status in ("Approved", "Withdrawn"):
            publication = frappe.db.get_value(PUBLICATION, {"revision": doc.revision}, "status") or "Failed"
            try:
                if _withdrawn(doc):
                    status = "Withdrawn"
                    if publication != "Removed":
                        publication = "Pending"
            except OSError:
                publication = "Failed"
        rows.append(dict(lesson=doc.lesson, base=doc.revision, body=doc.body, prior=doc.prior or "",
                         reason=doc.reason, status=status, author=doc.author, reviewer=doc.reviewer or "",
                         audience=doc.audience, target=doc.target, publication=publication,
                         version=doc.lesson_version))
    return dict(reviewer=reviewer, rows=rows)


def propose(user, row, body, reason, lesson="", base="", target="Workflow"):
    _access(user, row)
    _require(target in TARGETS and isinstance(body, str) and isinstance(reason, str)
             and 0 < len(body.strip()) <= 4000 and 0 < len(reason.strip()) <= 1000)
    prior, version = "", 1
    if lesson or base:
        previous = _current(row, lesson, base)
        _require(previous.status == "Rejected" and previous.author == user and previous.target == target)
        prior, version = previous.body, previous.lesson_version + 1
        frappe.db.set_value(LESSON, previous.name, {"is_current": 0})
    doc = frappe.get_doc(dict(doctype=LESSON, workspace=row.name, lesson=lesson or uuid.uuid4().hex,
                              lesson_version=version, author=user, audience=row.user_group,
                              review_group=row.reviewer_group, target=target, body=body.strip(),
                              prior=prior, reason=reason.strip(), reviewer="", status="Pending", is_current=1))
    doc.revision = _revision(doc)
    doc.insert(ignore_permissions=True)
    return list_lessons(user, row)


def review(user, row, lesson, decision, base):
    _require(_access(user, row))
    doc = _current(row, lesson, base)
    _require(doc.author != user)
    if decision == "withdraw":
        _require(doc.status == "Approved")
        _record_withdrawal(doc)
        frappe.db.set_value(LESSON, doc.name, {"status": "Withdrawn"})
        job = frappe.db.get_value(PUBLICATION, {"revision": doc.revision}, "name")
        _require(job)
        frappe.db.set_value(PUBLICATION, job, {"status": "Pending"})
    else:
        _require(decision in ("approve", "reject") and doc.status == "Pending"
                 and _allowed(doc.author, row))
        approved = decision == "approve"
        frappe.db.set_value(LESSON, doc.name, {"status": "Approved" if approved else "Rejected",
                                              "reviewer": user})
        if approved:
            # Same Frappe transaction. No network calls or commits on the review path.
            frappe.get_doc(dict(doctype=PUBLICATION, workspace=row.name, lesson=lesson,
                                revision=doc.revision, status="Pending")).insert(ignore_permissions=True)
    return list_lessons(user, row)


def _request(bank, method, path, payload=None):
    import requests

    destination = memory_config.destination()
    origin = destination["url"].rstrip("/")
    key = destination.get("key")
    url = urlsplit(origin)
    if (not url.hostname or url.username or url.password or url.path or url.query or url.fragment
            or not ((url.scheme == "https" and key)
                    or (url.scheme == "http" and url.hostname in ("127.0.0.1", "::1")))):
        raise OSError("Invalid private index configuration")
    with requests.Session() as session:
        session.trust_env = False
        response = session.request(method, f"{origin}/v1/default/banks/{bank}/{path}",
                                   headers={"Authorization": f"Bearer {key}"} if key else {},
                                   json=payload, timeout=(3, 20), allow_redirects=False)
        if response.status_code == 404 and method in ("GET", "DELETE"):
            return None
        if not 200 <= response.status_code < 300:
            raise OSError("Private index unavailable")
        return response.json() if response.content else {}


def _eligible(doc, row, allowed=None, reviewer=None):
    allowed = allowed or (lambda user: _allowed(user, row))
    reviewer = reviewer or (lambda user: _member(user, row.reviewer_group))
    return (row and row.enabled and row.allow_learning and doc.is_current and doc.status == "Approved"
            and _matches(doc, row) and doc.author != doc.reviewer
            and allowed(doc.author) and allowed(doc.reviewer)
            and reviewer(doc.reviewer) and not _withdrawn(doc))


def _workspace(name):
    return frappe.db.get_value("Muster Workspace", name,
                               ["name", "enabled", "allow_learning", "user_group", "reviewer_group"],
                               as_dict=True)


def _sync(job, doc):
    bank = _bank(job.workspace)
    path = "documents/" + job.revision
    row = _workspace(job.workspace)
    if doc.status == "Withdrawn" or _withdrawn(doc):
        _request(bank, "DELETE", path)
        return "Removed" if _request(bank, "GET", path) is None else "Pending"
    if not memory_config.publish_enabled(frappe.get_single("Muster Settings")):
        return "Pending"
    if not _eligible(doc, row):
        return "Failed"
    # If a previous process died after retain, first confirm the same ID. Even
    # a retry after a timeout uses replace semantics, never a generated ID.
    receipt = _request(bank, "GET", path)
    if receipt is None:
        result = _request(bank, "POST", "memories", {
            "items": [{"document_id": doc.revision, "content": doc.body}], "async": False,
        })
        if not result or not result.get("success"):
            return "Failed"
        receipt = _request(bank, "GET", path)
    if (receipt and receipt.get("id") == doc.revision and receipt.get("original_text") == doc.body
            and receipt.get("memory_unit_count", 0) > 0):
        return "Available"
    return "Pending"


def retry_publications():
    """Scheduler only. Reconcile the oldest jobs first, including restored indexes."""
    site = frappe.get_single("Muster Settings")
    if not site.enabled or not site.allow_learning:
        return
    jobs = frappe.get_all(PUBLICATION, filters={"status": ["in", ["Pending", "Failed", "Available"]]},
                          fields=["name", "workspace", "lesson", "revision"], order_by="modified asc",
                          limit_page_length=10)
    for job in jobs:
        # Same lock order as review. Never send a previously cached job payload.
        doc = frappe.db.get_value(LESSON, {"workspace": job.workspace, "lesson": job.lesson,
                                          "revision": job.revision}, FIELDS, as_dict=True, for_update=True)
        if doc and doc.status != "Withdrawn" and not memory_config.publish_enabled(site):
            frappe.db.commit()
            continue
        try:
            status = _sync(job, doc) if doc and doc.revision == _revision(doc) else "Failed"
        except (OSError, ValueError, TypeError, AttributeError):
            status = "Failed"
        frappe.db.set_value(PUBLICATION, job.name, {"status": status})
        frappe.db.commit()


def _search_terms(row, query):
    # Never forward a chat message. Use only words from approved, available
    # lessons, in a fixed order that cannot reproduce the user's transcript.
    available = frappe.get_all(PUBLICATION, filters={"workspace": row.name, "status": "Available"},
                               fields=["revision"], limit_page_length=200, order_by="creation desc")
    if not available:
        return None
    docs = frappe.get_all(LESSON, filters={"workspace": row.name, "status": "Approved", "is_current": 1,
                                          "revision": ["in", [item.revision for item in available]]},
                          fields=FIELDS)
    wanted = set(re.findall(r"\w{2,}", query.casefold()))
    terms = set()
    eligible = False
    allowed = cache(lambda user: _allowed(user, row))
    reviewer = cache(lambda user: _member(user, row.reviewer_group))
    for doc in docs:
        if not _eligible(doc, row, allowed, reviewer):
            continue
        eligible = True
        terms.update(wanted.intersection(re.findall(r"\w{2,}", doc.body.casefold())))
    if not eligible:
        return None
    return " ".join(sorted(terms)[:32]) or "approved workspace guidance"


def recall(user, row, query):
    _require(memory_config.recall_enabled(frappe.get_single("Muster Settings")))
    _access(user, row)
    row = _workspace(row.name)
    _require(row and row.enabled)
    _access(user, row)
    _require(isinstance(query, str) and 0 < len(query.strip()) <= 1000)
    try:
        terms = _search_terms(row, query)
        if not terms:
            return dict(rows=[])
        result = _request(_bank(row.name), "POST", "memories/recall", {"query": terms})
        row = _workspace(row.name)
        _require(row and row.enabled)
        _access(user, row)
        ids = list(dict.fromkeys(hit["document_id"] for hit in result["results"][:100]
                                 if isinstance(hit.get("document_id"), str)))
        rows = []
        if ids:
            docs = frappe.get_all(LESSON, filters={"workspace": row.name, "revision": ["in", ids],
                                                    "is_current": 1, "status": "Approved"}, fields=FIELDS)
            for doc in sorted(docs, key=lambda item: ids.index(item.revision)):
                if (_eligible(doc, row)
                        and frappe.db.get_value(PUBLICATION, {"revision": doc.revision}, "status") == "Available"):
                    rows.append(dict(lesson=doc.lesson, base=doc.revision, body=doc.body,
                                     target=doc.target, version=doc.lesson_version))
        return dict(rows=rows)
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        frappe.throw("The private lesson index is unavailable.")
