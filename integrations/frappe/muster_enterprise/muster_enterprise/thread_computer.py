"""Read-only on-screen verification of one Task for a scheduled Muster thread action.

Not whitelisted and never run from a web request. ``verify`` re-checks the bound employee, workspace and live
record permission, then hands a correlated request to the site's opt-in visual worker through a private
per-site file queue. Only a strictly correlated structured answer that matches the live Task the employee may
read is reported; worker output is never echoed. No browser, shell or external command is started here.
Spec: ../THREAD_COMPUTER.md.
"""

import json
import os
import stat
import time
import uuid

import frappe
from muster_enterprise.config import get as setting

from muster_enterprise import api, records

CONFIG_KEY = "muster_thread_tools"
BINDING = {"employee", "workspace", "access_token_encrypted", "computer"}
KINDS = {"Task"}
REPLY = {"id", "employee", "workspace", "kind", "name", "ok", "priority", "status"}
WAIT = 55
POLL = 0.25
LIMIT = 4096
FAIL = "I couldn't verify that task on screen right now. Please open it in Muster to check."


def _text(value, size=140):
    return isinstance(value, str) and bool(value) and value == value.strip() and len(value) <= size


def _binding(user, workspace):
    data = setting(CONFIG_KEY)
    if not (isinstance(data, dict) and data.get("enabled") is True):
        return False
    bindings = data.get("bindings")
    if not (isinstance(bindings, list) and all(isinstance(b, dict) and set(b) == BINDING for b in bindings)):
        return False
    mine = [b for b in bindings if b["employee"] == user and b["workspace"] == workspace]
    return len(mine) == 1 and mine[0]["computer"] is True


def _actor(user):
    if getattr(frappe.local, "request", None) is not None:
        return False
    if not _text(user) or user in ("Guest", "Administrator") or frappe.session.user != user:
        return False
    if not frappe.db.get_value("User", user, "enabled"):
        return False
    return "System Manager" not in (frappe.get_roles(user) or [])


def _workspace(user, workspace):
    row = next((r for r in api.workspaces(user) if r.name == workspace), None)
    if not (row and row.enabled and row.allow_records and row.allow_browser):
        return None
    return row


def _live(row, kind, name):
    doc = records.load(row, kind, name)
    doc.apply_fieldlevel_read_permissions()
    priority, status = doc.get("priority"), doc.get("status")
    if not (_text(priority, 60) and _text(status, 60) and doc.name == name):
        return None
    return priority, status


def _guard(guard):
    try:
        return guard() is True
    except Exception:
        return False


def _queue():
    path = frappe.get_site_path("private", "muster-computer")
    info = os.lstat(path)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        return None
    return path


def _remove(path):
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass


def _write(path, payload):
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        with os.fdopen(fd, "w") as handle:
            json.dump(payload, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    finally:
        _remove(tmp)


def _read(path):
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > LIMIT:
            return False
        try:
            return json.loads(handle.read(LIMIT + 1).decode("utf-8"))
        except ValueError:
            return False


def _ask(queue, payload):
    request = os.path.join(queue, payload["id"] + ".request.json")
    response = os.path.join(queue, payload["id"] + ".response.json")
    try:
        _write(request, payload)
        deadline = time.monotonic() + WAIT
        while time.monotonic() < deadline:
            reply = _read(response)
            if reply is not None:
                return reply or None
            time.sleep(POLL)
        return None
    finally:
        _remove(request)
        _remove(response)


def _matches(reply, payload):
    if not (isinstance(reply, dict) and set(reply) == REPLY and reply["ok"] is True):
        return False
    if any(reply[key] != payload[key] for key in ("id", "employee", "workspace", "kind", "name")):
        return False
    return _text(reply["priority"], 60) and _text(reply["status"], 60)


def _verify(user, workspace, kind, name, guard):
    if not (_actor(user) and _text(workspace) and kind in KINDS and _text(name) and callable(guard)):
        return None
    if not _binding(user, workspace):
        return None
    row = _workspace(user, workspace)
    if not row or not _guard(guard) or not _live(row, kind, name):
        return None
    queue = _queue()
    if not queue:
        return None
    payload = {"id": uuid.uuid4().hex, "employee": user, "workspace": workspace, "kind": kind, "name": name,
               "created_ms": int(time.time() * 1000)}
    reply = _ask(queue, payload)
    if not _matches(reply, payload) or not _guard(guard):
        return None
    if not (_actor(user) and _binding(user, workspace)):
        return None
    row = _workspace(user, workspace)
    live = row and _live(row, kind, name)
    if not live or live != (reply["priority"], reply["status"]):
        return None
    priority, status = live
    return f"Verified on screen: Task {name} is {status} with {priority} priority."


def verify(user, workspace, kind, name, guard):
    """Return a verified Task priority/status sentence for ``user``, or a friendly failure message."""
    try:
        return _verify(user, workspace, kind, name, guard) or FAIL
    except Exception:
        return FAIL
