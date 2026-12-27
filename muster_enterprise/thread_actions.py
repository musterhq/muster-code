"""Explicit record commands in enterprise Mattermost threads. Spec: ../THREAD_ACTIONS.md.

execute() returns None for anything that is not one exact, anchored @muster command, so ordinary
thread text, quotes, negations and prompts never reach a tool. Every tool call is preceded by guard().
"""
import json
import re

import frappe

ID = r"(?P<id>[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)"
KIND = r"(?P<kind>[A-Za-z][A-Za-z ]{0,60}?)"
SET = re.compile(rf"@muster\s+set\s+{KIND}\s+{ID}\s+(?P<field>[A-Za-z][A-Za-z0-9 _]{{0,60}}?)\s+to\s+(?P<value>\S.{{0,139}})", re.I)
SHOW = re.compile(rf"@muster\s+show\s+{KIND}\s+{ID}", re.I)
VERIFY = re.compile(rf"@muster\s+verify\s+{KIND}\s+{ID}\s+(?:on\s+screen|using\s+computer\s+use)", re.I)
NEGATION = re.compile(r"\b(?:not|never|no|don'?t|dont|ignore|instead)\b", re.I)
UNSAFE = re.compile(r"[\"'`<>{}\[\]\\]|://|\bwww\.|@", re.I)
PROTECTED = {"name", "company", "project", "status", "docstatus", "owner", "workflow_state", "amended_from",
             "modified", "modified_by", "creation", "source_system", "custom_source_system", "origin_system",
             "custom_origin_system"}
TYPES = {"Select", "Data", "Small Text", "Date"}
UNAVAILABLE = "Thread record actions aren’t available here."
STOPPED = "Stopped: this thread action is no longer allowed."


class Stop(Exception):
    pass


class Failed(Exception):
    pass


def parse(text):
    if not isinstance(text, str):
        return None
    text = text.strip()
    if not text or "\n" in text or "\r" in text or len(text) > 400 or text.lower().count("@muster") != 1:
        return None
    for verb, pattern in (("set", SET), ("show", SHOW), ("verify", VERIFY)):
        match = pattern.fullmatch(text)
        if match:
            parts = match.groupdict()
            value = parts.get("value")
            if value is not None and (NEGATION.search(value) or UNSAFE.search(value)):
                return None
            if NEGATION.search(parts["kind"]) or NEGATION.search(parts.get("field") or ""):
                return None
            return dict(parts, verb=verb, kind=" ".join(parts["kind"].split()),
                        field=" ".join((parts.get("field") or "").split()), value=(value or "").strip())
    return None


def execute(user, workspace, text, guard):
    from muster_enterprise import thread_flow
    if thread_flow.claims(text):
        return thread_flow.execute(user, workspace, text, guard)
    command = parse(text)
    if command is None:
        return None
    if "highrise" in text.lower():
        return "That action isn’t available from a thread."
    try:
        kinds = permitted(user, workspace, command["verb"] == "verify")
    except Exception:
        return UNAVAILABLE
    if kinds is None:
        return UNAVAILABLE
    kind = next((k for k in kinds if k.casefold() == command["kind"].casefold() and k != "Daily brief"), None)
    if not kind:
        return f"{command['kind']} records aren’t available in this workspace."
    name = command["id"]
    try:
        return globals()["_" + command["verb"]](user, workspace, kind, name, command, guard)
    except Stop:
        return STOPPED


def permitted(user, workspace, computer=False):
    from muster_enterprise import api, records
    if not user or getattr(frappe.session, "user", None) != user or getattr(frappe.local, "request", None):
        return None
    conf = (frappe.conf or {}).get("muster_thread_tools")
    if not isinstance(conf, dict) or conf.get("enabled") is not True or not isinstance(conf.get("bindings"), list):
        return None
    mine = [b for b in conf["bindings"] if isinstance(b, dict) and b.get("employee") == user]
    if len(mine) != 1 or mine[0].get("workspace") != workspace or (computer and mine[0].get("computer") is not True):
        return None
    row = next((r for r in api.workspaces(user) or [] if r.name == workspace), None)
    if not row or not (row.allow_records and row.allow_agent and row.allow_inbox):
        return None
    kinds = records.allowed(row)
    return [k for k in kinds if isinstance(k, str)] or None


def _check(guard):
    try:
        allowed = guard() is True
    except Exception:
        allowed = False
    if not allowed:
        raise Stop


def _call(user, workspace, method, fields, guard):
    from muster_enterprise.thread_mcp import call
    _check(guard)
    try:
        result = call(user, workspace, method, fields)
    except Stop:
        raise
    except Exception as error:
        raise Failed from error
    rows = result.get("rows") if isinstance(result, dict) else None
    if not isinstance(rows, list) or not rows or not isinstance(rows[0], dict):
        raise Failed
    return rows[0]


def _read(user, workspace, kind, name, guard, need_editor=False):
    row = _call(user, workspace, "record", dict(doctype=kind, record=name), guard)
    title = row.get("title")
    if not isinstance(title, str) or title.casefold() != name.casefold():
        raise Failed
    editor = []
    if need_editor:
        try:
            editor = json.loads(row.get("editor") or "[]")
        except (TypeError, ValueError):
            raise Failed
        if not isinstance(editor, list) or not all(isinstance(item, dict) for item in editor):
            raise Failed
        if not isinstance(row.get("updated"), str) or not row["updated"]:
            raise Failed
    return row, title, editor


def _unreachable(kind, name):
    return f"Couldn’t reach {kind} {name} right now. Nothing was changed."


def _show(user, workspace, kind, name, command, guard):
    try:
        row, name, _ = _read(user, workspace, kind, name, guard)
    except Failed:
        return _unreachable(kind, name)
    status = row.get("status") if isinstance(row.get("status"), str) else ""
    priority = ""
    try:
        editor = json.loads(row.get("editor") or "[]")
        priority = next((str(i.get("value") or "") for i in editor if isinstance(i, dict) and i.get("key") == "priority"), "")
    except (TypeError, ValueError):
        pass
    if not priority:
        try:
            pairs = json.loads(row.get("values") or "[]")
            priority = next((str(p[1]) for p in pairs if isinstance(p, list) and len(p) == 2
                             and str(p[0]).casefold() == "priority"), "")
        except (TypeError, ValueError):
            pass
    parts = [f"status {status[:80]}" if status else "", f"priority {priority[:80]}" if priority else ""]
    parts = [p for p in parts if p]
    return f"{kind} {name}: " + (", ".join(parts) if parts else "no status or priority shown") + "."


def _verify(user, workspace, kind, name, command, guard):
    try:
        _, name, _ = _read(user, workspace, kind, name, guard)
    except Failed:
        return _unreachable(kind, name)
    from muster_enterprise.thread_computer import verify
    _check(guard)
    try:
        evidence = verify(user, workspace, kind, name, guard)
    except Stop:
        raise
    except Exception:
        evidence = None
    if not isinstance(evidence, str) or not evidence.strip():
        return f"Couldn’t check {kind} {name} on screen."
    return f"Checked {kind} {name} on screen: {' '.join(evidence.split())[:500]}"


def _matches(item, field):
    wanted = field.casefold()
    key = str(item.get("key") or "")
    return wanted in {key.casefold(), key.replace("_", " ").casefold(), str(item.get("label") or "").casefold()}


def _coerce(item, value):
    kind = item.get("type")
    if kind == "Select":
        options = [str(o) for o in item.get("options") or [] if o not in (None, "")]
        return next((o for o in options if o.casefold() == value.casefold()), None), options
    if kind == "Date":
        return (value if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else None), []
    return value, []


def _set(user, workspace, kind, name, command, guard):
    field, value = command["field"], command["value"]
    try:
        row, name, editor = _read(user, workspace, kind, name, guard, need_editor=True)
    except Failed:
        return _unreachable(kind, name)
    usable = [i for i in editor if i.get("key") not in PROTECTED and not i.get("read_only") and i.get("type") in TYPES]
    if not usable:
        return f"{kind} {name} can’t be edited from a thread."
    item = next((i for i in editor if _matches(i, field)), None)
    if item is not None and item.get("key") in PROTECTED:
        return f"{item.get('label') or field} can’t be changed from a thread."
    if item is None or item not in usable or field.casefold().replace(" ", "_") in PROTECTED:
        return f"“{field}” isn’t an editable field on {kind} {name}."
    label, key = str(item.get("label") or item["key"]), item["key"]
    new, options = _coerce(item, value)
    if new is None:
        if options:
            return f"“{value}” isn’t one of {', '.join(options)} for {label}."
        return f"“{value}” isn’t a valid {label}."
    old = "" if item.get("value") is None else str(item.get("value"))
    if old == new:
        return f"{kind} {name} {label.lower()} is already {new}."
    try:
        result = _call(user, workspace, "update_record", dict(doctype=kind, record=name, base=row["updated"],
                                                               edits=json.dumps({key: new})), guard)
    except Failed:
        return f"Couldn’t confirm whether {kind} {name} was updated. Please check the record."
    outcome = result.get("outcome")
    if outcome == "stale":
        return f"Not saved: {kind} {name} changed meanwhile. {label} is still {old or 'blank'}."
    if outcome == "review":
        return f"Not saved: the site didn’t accept {new} for {kind} {name} {label.lower()}."
    unconfirmed = f"Saved {kind} {name} but couldn’t confirm {label.lower()} is {new}. Please check the record."
    if outcome != "saved":
        return f"Couldn’t confirm whether {kind} {name} was updated. Please check the record."
    try:
        _, _, after = _read(user, workspace, kind, name, guard, need_editor=True)
    except Failed:
        return unconfirmed
    current = next((i.get("value") for i in after if i.get("key") == key), None)
    if current is None or str(current) != new:
        return unconfirmed
    return f"Updated {kind} {name}: {label} changed from {old or 'blank'} to {new}."
