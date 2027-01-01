"""Private desktop chat metadata. The existing conversation and its messages stay in place."""
import re
import unicodedata

import frappe

from muster_enterprise import api, policy

CHAT = "Muster Chat"
ORDERS = "Muster Work Order"


def list_fields():
    """Older sites can still list history while the new field is being installed."""
    return ["archived"] if frappe.db.has_column(CHAT, "archived") is True else []


def projected(user, workspace):
    """One bounded set of order IDs for a list, including inaccessible source projections."""
    if frappe.db.table_exists(ORDERS) is not True:
        return set()
    return set(frappe.get_all(ORDERS, filters={"employee":user, "workspace":workspace},
                              pluck="conversation", limit_page_length=0))


def _reserved(title):
    return bool(re.match(r"^mattermost\s*·", unicodedata.normalize("NFKC", title).strip(), re.I))


def display(chat, generated=None):
    """Only project metadata for a chat already passed by the history visibility checks."""
    title = chat.get("chat_title") or ""
    conversation = chat.get("conversation") or ""
    owner, workspace = chat.get("owner"), chat.get("workspace")
    if generated is None:
        generated = projected(owner, workspace)
    editable = ("archived" in chat and bool(api.CHAT_ID.fullmatch(conversation))
                and owner == frappe.session.user and not _reserved(title) and conversation not in generated
                and chat.get("chat_key") == policy.request_key(chat.get("site_id"), owner, workspace, "Chat", conversation))
    return dict(title=title, archived="1" if chat.get("archived") in (1, "1") else "0",
                editable="1" if editable else "0")


def change(workspace, conversation, action, title=""):
    from muster_enterprise.flow_bridge import _desktop

    if (not isinstance(workspace, str) or not workspace or not isinstance(conversation, str)
            or not api.CHAT_ID.fullmatch(conversation) or action not in ("rename", "archive", "restore")
            or not isinstance(title, str)):
        api.deny()
    site, user, row = api.access(workspace, "Agent")
    _desktop(site)
    if user != frappe.session.user or row.name != workspace or not list_fields():
        api.deny()
    if action == "rename":
        if (not title.strip() or len(title) > 140 or not title.isprintable()
                or "<" in title or ">" in title or _reserved(title)):
            api.deny()
        update = {"chat_title":title.strip()}
    else:
        if title:
            api.deny()
        update = {"archived":int(action == "archive")}

    scope = dict(site_id=site.site_id, owner=user, workspace=workspace, conversation=conversation,
                 chat_key=api._thread(site, user, workspace, conversation))
    chat = frappe.db.get_value(CHAT, scope, [*api.CHAT_FIELDS, "archived"], as_dict=True, for_update=True)
    # Do not trust case-insensitive database comparisons for a tenant or user boundary.
    if not chat or any(chat.get(key) != value for key, value in scope.items()):
        api.deny()
    generated = projected(user, workspace)
    if display(chat, generated)["editable"] != "1":
        api.deny()
    if any(chat.get(key) != value for key, value in update.items()):
        frappe.db.set_value(CHAT, chat.name, update, update_modified=False)
        chat.update(update)
    return dict(site_id=site.site_id, rows=[dict(id=conversation, **display(chat, generated))])


def require_active(site, user, workspace, conversation, thread, *, lock=False):
    """New UUIDs have no row yet. Hold the row lock through finalization of existing chats."""
    if not thread or not list_fields():
        return
    scope = dict(site_id=site.site_id, owner=user, workspace=workspace, conversation=conversation, chat_key=thread)
    chat = frappe.db.get_value(CHAT, scope, [*scope, "archived"], as_dict=True, for_update=lock)
    if chat and (chat.get("archived") not in (None, 0, "0")
                 or any(chat.get(key) != value for key, value in scope.items())):
        api.deny()
