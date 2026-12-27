"""Private flow proposals and decision receipts. Internal API only; callers check tool permissions."""
import hashlib
import json
import uuid
from datetime import timedelta

import frappe
from frappe.utils import get_datetime, now_datetime

DOCTYPE = "Muster Flow Request"
TTL = timedelta(minutes=15)
FIELDS = ["name", "employee", "workspace", "request_id", "tool", "arguments", "arguments_hash", "status",
          "proposed_at", "expires_at", "result"]
BLOCKED_USERS = {"", "Guest", "Administrator"}


def _employee(user):
    session = getattr(getattr(frappe, "session", None), "user", None)
    if not isinstance(user, str) or user in BLOCKED_USERS or user != session:
        frappe.throw("Not permitted", frappe.PermissionError)
    return user


def _text(value, label):
    if not isinstance(value, str) or not value.strip() or len(value) > 140:
        frappe.throw(f"Invalid {label}")
    return value


def _request_id(value):
    try:
        parsed = uuid.UUID(_text(value, "request id"))
    except ValueError:
        parsed = None
    if parsed is None or str(parsed) != value.lower():
        frappe.throw("Invalid request id")
    return str(parsed)


def _key(user, workspace, request_id):
    site = getattr(getattr(frappe, "local", None), "site", "") or ""
    raw = json.dumps([site, user, workspace, request_id], separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def _canonical(arguments):
    if not isinstance(arguments, dict):
        frappe.throw("Invalid arguments")
    try:
        return json.dumps(arguments, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    except (TypeError, ValueError):
        frappe.throw("Invalid arguments")


def _row(key, user, lock=False):
    return frappe.db.get_value(DOCTYPE, {"request_key": key, "employee": user}, FIELDS, as_dict=True,
                               for_update=lock)


def _expired(row):
    return now_datetime() > get_datetime(row.expires_at)


def _receipt(row):
    if row.status == "Applied":
        return {"status": "applied", "result": json.loads(row.result) if row.result else None}
    if row.status == "Denied":
        return {"status": "denied"}
    if row.status == "Expired" or _expired(row):
        return {"status": "expired"}
    return {"status": "pending", "request_id": row.request_id}


def propose(user, workspace, tool, arguments, request_id):
    user = _employee(user)
    workspace = _text(workspace, "workspace")
    tool = _text(tool, "tool")
    request_id = _request_id(request_id)
    body = _canonical(arguments)
    digest = hashlib.sha256(body.encode()).hexdigest()
    key = _key(user, workspace, request_id)
    row = _row(key, user)
    if row is None:
        now = now_datetime()
        frappe.db.savepoint("muster_flow_propose")
        try:
            frappe.get_doc({"doctype": DOCTYPE, "request_key": key, "employee": user, "workspace": workspace,
                            "request_id": request_id, "tool": tool, "arguments": body, "arguments_hash": digest,
                            "status": "Pending", "proposed_at": now, "expires_at": now + TTL}
                           ).insert(ignore_permissions=True)
            return {"status": "pending", "request_id": request_id}
        except (frappe.DuplicateEntryError, frappe.UniqueValidationError):
            frappe.db.rollback(save_point="muster_flow_propose")
            row = _row(key, user, lock=True)
            if row is None:
                raise
    if row.tool != tool or row.arguments_hash != digest:
        frappe.throw("Request id already used with different arguments")
    return _receipt(row)


def list_pending(user, workspace):
    user = _employee(user)
    workspace = _text(workspace, "workspace")
    now = now_datetime()
    rows = frappe.get_all(DOCTYPE, filters={"employee": user, "workspace": workspace, "status": "Pending"},
                          fields=["request_id", "tool", "arguments", "proposed_at", "expires_at"],
                          order_by="proposed_at asc")
    return [{"request_id": row["request_id"], "tool": row["tool"], "arguments": json.loads(row["arguments"] or "{}"),
             "created": row["proposed_at"]} for row in rows if get_datetime(row["expires_at"]) >= now]


def decide(user, workspace, request_id, approve, execute):
    user = _employee(user)
    workspace = _text(workspace, "workspace")
    request_id = _request_id(request_id)
    if not isinstance(approve, bool):
        frappe.throw("Approval must be true or false")
    if not callable(execute):
        frappe.throw("Invalid executor")
    row = _row(_key(user, workspace, request_id), user, lock=True)
    if row is None or row.workspace != workspace:
        frappe.throw("Request not found")
    if row.status != "Pending":
        return _receipt(row)
    if _expired(row):
        frappe.db.set_value(DOCTYPE, row.name, {"status": "Expired", "decided_at": now_datetime()},
                            update_modified=False)
        return {"status": "expired"}
    if not approve:
        frappe.db.set_value(DOCTYPE, row.name, {"status": "Denied", "decided_at": now_datetime()},
                            update_modified=False)
        return {"status": "denied"}
    result = execute(row.tool, json.loads(row.arguments or "{}"))
    stored = json.dumps(result, sort_keys=True, default=str)
    frappe.db.set_value(DOCTYPE, row.name, {"status": "Applied", "decided_at": now_datetime(), "result": stored},
                        update_modified=False)
    return {"status": "applied", "result": json.loads(stored)}


def status(user, workspace, request_id):
    """Read an employee's own receipt without replaying the proposed action."""
    user = _employee(user)
    key = _key(user, _text(workspace, "workspace"), _request_id(request_id))
    row = _row(key, user)
    if not row or row.employee != user or row.workspace != workspace:
        frappe.throw("Request unavailable", frappe.PermissionError)
    return row.tool, json.loads(row.arguments), _receipt(row)
