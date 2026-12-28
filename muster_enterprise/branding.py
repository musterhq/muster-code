"""Display-only labels. Never substitute these values into identifiers, prompts or permissions."""
import re
import unicodedata

import frappe

DEFAULTS = {
    "app": "Muster", "inbox": "Inbox", "new_chat": "New chat", "search": "Search chats",
    "projects": "Projects", "discussion": "Discussion", "board": "Board", "team": "Team",
    "notes": "My notes", "settings": "Settings", "skills": "Skills & plugins", "memory": "Memory",
    "connections": "My connections", "drafts": "Drafts", "records": "Records", "orders": "Purchase orders",
    "pinned": "Pinned", "chats": "Chats", "workspace": "Workspace", "agent": "Agent",
    "automations": "Automations", "ledger": "Ledger", "access": "Access", "browser": "Browser",
    "computer": "Computer use", "files": "Files and folders", "message": "Do anything",
    "send": "Send", "sign_out": "Sign out", "appearance": "Appearance", "notifications": "Notifications",
    "account": "Account", "commands": "Commands",
}
WIDGETS = {"widget_team_discussion": "discussion", "widget_project_tasks": "tasks"}


def _identity(value):
    # Fold width, case and punctuation differences while retaining script-specific vowel signs.
    folded = unicodedata.normalize("NFKC", value).casefold()
    return "".join(c for c in folded if unicodedata.category(c)[0] in "LMN")


def _safe(value):
    if not isinstance(value, str) or len(value) > 40 or value != value.strip():
        return False
    for text in (value, unicodedata.normalize("NFKC", value)):
        if not any(c.isalpha() for c in text):
            return False
        if any(unicodedata.category(c)[0] not in "LMN" and c not in " &+(),.-/'’–—" for c in text):
            return False
    return True


def labels(site, *, validate=False):
    # Reserve default button names even when renamed. A different control must never impersonate one.
    seen = {_identity(value): key for key, value in DEFAULTS.items()}
    result = {}
    for key, default in DEFAULTS.items():
        value = getattr(site, "label_" + key, None)
        if value in (None, "", default):
            continue
        if not _safe(value) or seen.get(_identity(value), key) != key:
            if validate:
                frappe.throw(f"Choose a distinct plain-text label for {default} with up to 40 characters, "
                             "or clear the field to use the default.")
            return {}
        seen[_identity(value)] = key
        result[key] = value
    return result


def team_widgets(site):
    return [name for field, name in WIDGETS.items()
            if type(value := getattr(site, field, None)) in (bool, int) and value == 1]


def frontend(site, *, validate=False):
    """Only identify the reviewed build. The desktop must independently verify its local bytes."""
    enabled = getattr(site, "frontend_enabled", None)
    name = getattr(site, "frontend_name", None)
    digest = getattr(site, "frontend_digest", None)
    active = type(enabled) in (bool, int) and enabled == 1
    if not active and not validate:
        return None
    valid_name = (isinstance(name, str) and _safe(name)
                  and all(c.isalnum() or unicodedata.category(c).startswith("M") or c in " ._-" for c in name))
    valid_digest = isinstance(digest, str) and re.fullmatch(r"[a-f0-9]{64}", digest)
    if validate:
        if enabled is not None and not (type(enabled) in (bool, int) and enabled in (0, 1)):
            frappe.throw("Choose whether to approve a local frontend.")
        if (active or name not in (None, "")) and not valid_name:
            frappe.throw("Enter a plain build name of up to 40 characters without a path or URL.")
        if (active or digest not in (None, "")) and not valid_digest:
            frappe.throw("Enter the exact folder SHA-256 digest using 64 lowercase hexadecimal characters.")
    return dict(name=name, digest=digest) if active and valid_name and valid_digest else None


def validate(site):
    frappe.only_for("System Manager")
    labels(site, validate=True)
    frontend(site, validate=True)
    for field in WIDGETS:
        value = getattr(site, field, None)
        if value is not None and not (type(value) in (bool, int) and value in (0, 1)):
            frappe.throw("Choose whether to display each built-in team widget.")
