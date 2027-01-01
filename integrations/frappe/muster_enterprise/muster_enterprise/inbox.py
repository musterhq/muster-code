"""A personal, live inbox. Persist read state only, never the source notification or ERP text."""

import json
import re
import unicodedata

import frappe

from muster_enterprise import api, policy, records, task_wake

RECEIPT = "Muster Inbox Receipt"
LIMIT = 50
SENDER_LIMIT = 80
ALERT_TYPES = {"Assignment", "Mention", "Share", "Alert"}
EMAIL = re.compile(r"\S*@\S*")


def wake(doc, method=None):
    """Invalidate the recipient's view after commit. The event grants no access."""
    recipient = None
    if doc.doctype == "Muster Message" and doc.visibility == "Agent" and doc.author:
        recipient = doc.owner
    elif (doc.doctype == "Notification Log" and doc.type in ALERT_TYPES and doc.document_type in records.KINDS
          and doc.document_name and doc.source_doctype != "Communication"):
        recipient = doc.for_user
    elif doc.doctype == "ToDo" and doc.reference_type in records.KINDS and doc.reference_name:
        recipient = doc.allocated_to
        task_wake.queue(doc)
    if recipient and recipient != "Guest":
        frappe.publish_realtime("muster_inbox", {}, user=recipient, after_commit=True)

MATTERMOST_MENTION = "mattermost-mention"
EVENT_ORIGINS = (("event-gmail:", "Gmail"), ("event-gchat:", "Google Chat"), ("event-whatsapp:", "WhatsApp"))
QUEUE = "Muster Inbox Task"
QUEUE_FINAL = ("review", "failed", "blocked")
QUEUE_STEPS = ("queued", "running") + QUEUE_FINAL
MATTERMOST_REPLY = re.compile(r"^Mattermost @Muster request from .*?: replied in the thread(?: as Muster)?\.\s*(.*)\Z", re.S)


def _sender(value):
    """Display-only name. Strip controls, bidi overrides and addresses; never echo an email."""
    if not isinstance(value, str):
        return "Someone"
    text = "".join(ch for ch in value if unicodedata.category(ch) not in ("Cc", "Cf"))
    text = " ".join(EMAIL.sub(" ", text).replace("<", " ").replace(">", " ").split())
    return text[:SENDER_LIMIT].strip() or "Someone"


def _user_name(user):
    return _sender(frappe.db.get_value("User", user, "full_name")) if user else "Someone"


def _item(site, user, workspace, source, event, title, detail, kind="", name="", origin="", sender="Someone"):
    created = str(event["creation"])
    key = policy.request_key(site.site_id, user, workspace, "Inbox", [source, event["name"], created])
    return dict(id=key, source=source, origin=origin, sender=_sender(sender), title=title, detail=detail,
                record_type=kind, record_id=name,
                creation=created, read="1" if event.get("read") == 1 else "0")


def _linked_events(site, user, row, allowed, resolve):
    # Never fetch historical descriptions, links, attachments or email bodies. A notification
    # can outlive access to its target or include fields the recipient can no longer read.
    if not allowed:
        return
    for source, owner, kind_key, name_key, extra in (
        ("Notification Log", "for_user", "document_type", "document_name", ["read", "type", "source_doctype", "from_user"]),
        ("ToDo", "allocated_to", "reference_type", "reference_name", ["priority", "date", "assigned_by"]),
    ):
        if not frappe.has_permission(source, "read"):
            continue
        filters = {owner: user, kind_key: ["in", sorted(allowed)]}
        if source == "ToDo":
            filters["status"] = "Open"
        else:
            filters["type"] = ["in", sorted(ALERT_TYPES)]
        events = frappe.get_list(source, filters=filters, fields=["name", "creation", kind_key, name_key, *extra],
                                 order_by="creation desc, name desc", limit_page_length=LIMIT)
        for event in events:
            if event.get("source_doctype") == "Communication":
                continue
            kind, name = event.get(kind_key), event.get(name_key)
            target = resolve(kind, name)
            if not target:
                continue
            if source == "ToDo":
                title = f"{kind} {name} assigned to you"
                detail = " · ".join(filter(None, [event.get("priority"), f"Due {event['date']}" if event.get("date") else ""]))
                origin, sender = "Task assignment", _user_name(event.get("assigned_by"))
            else:
                title = f"{kind} {name}"
                detail = " · ".join(filter(None, [event.get("type"), target.get("status")]))
                origin, sender = "Notification", _user_name(event.get("from_user"))
            yield _item(site, user, row.name, source, event, title, detail, kind, name, origin, sender)


def _event_origin(conversation):
    return next((origin for prefix, origin in EVENT_ORIGINS if (conversation or "").startswith(prefix)), "")


def _detail(body, mention):
    text = body if isinstance(body, str) else ""
    match = MATTERMOST_REPLY.match(text) if mention else None
    if match and match.group(1).strip():
        text = match.group(1)
    return " ".join(text.split())[:240]


def _identifiers(raw):
    values = json.loads(raw)
    if not isinstance(values, list) or not all(isinstance(v, str) and v for v in values):
        raise ValueError
    return set(values)


def _queue_threads(site, user, workspace, messages):
    """One scoped read of this employee's queue rows in this workspace, keyed by private chat thread."""
    if not any(m.get("request_key") and m.get("conversation") for m in messages):
        return {}
    try:
        exists = getattr(frappe.db, "table_exists", None)
        if not callable(exists) or not exists(QUEUE):
            return {}
        rows = frappe.get_all(QUEUE, filters={"employee": user, "workspace": workspace},
                              fields=["name", "conversation"], limit_page_length=0) or []
        threads = {}
        for queued in rows:
            conversation = queued.get("conversation")
            if queued.get("name") and isinstance(conversation, str) and conversation:
                thread = policy.request_key(site.site_id, user, workspace, "Chat", conversation)
                threads[thread] = queued["name"]
        return threads
    except Exception:
        frappe.clear_last_message()
        return {}


def _queue_step(site, user, workspace, message, threads):
    """The authenticated progress state of a queued-job message, or None. Never inferred from text."""
    name = threads.get(message.get("conversation") or "")
    key, body = message.get("request_key"), message.get("body")
    if not name or not key or not isinstance(body, str):
        return None
    if key == name:
        return "queued"
    for state in QUEUE_STEPS:
        if key == policy.request_key(site.site_id, user, workspace, "InboxTaskProgress", [name, state, body]):
            return state
    return None


def _chat_links(site, user, workspace, keys):
    """Resolve private storage keys only within this recipient's visible chat list."""
    if not keys:
        return {}
    scope = dict(site_id=site.site_id, owner=user, workspace=workspace)
    chats = frappe.get_all("Muster Chat", filters={**scope, "chat_key": ["in", sorted(keys)]},
                           fields=api.CHAT_FIELDS, limit_page_length=len(keys))
    links = {}
    for chat in chats:
        key, public = chat.get("chat_key"), chat.get("conversation")
        if key not in keys or any(chat.get(k) != value for k, value in scope.items()):
            continue
        if not isinstance(public, str) or not api.CHAT_ID.fullmatch(public):
            continue
        if api._thread(site, user, workspace, public) == key and api._chat_visible(user, workspace, chat):
            links[key] = public
    return links


def _replies(site, user, row, resolve):
    if not api.agent_available(row):
        return
    # Muster Message is a private internal doctype. Restrict even administrators to their
    # own authored-by-agent rows. The user's prompts, private notes and team chat stay out.
    messages = frappe.get_all("Muster Message",
        filters={"owner": user, "workspace": row.name, "visibility": "Agent", "author": ["is", "set"]},
        fields=["name", "creation", "author", "body", "request_key", "orders_used", "revisions_used",
                "record_id", "record_type", "document_id", "conversation"], order_by="creation desc, name desc", limit_page_length=LIMIT)
    from muster_enterprise import thread_history
    bridged = thread_history.bridge_keys(user, row.name)
    from muster_enterprise import order_history
    work_orders = order_history.index(site,user,row.name)
    orders = revisions = None
    threads = _queue_threads(site, user, row.name, messages)
    finals = set()
    pending = []
    for message in messages:
        conversation=message.get("conversation")
        if conversation in work_orders:
            order=work_orders[conversation]
            if order and order.result and order.result==message.get("body") and conversation not in finals:
                finals.add(conversation)
                yield _item(site,user,row.name,"Agent",message,order.task,order.result,"Task",order.task,
                            origin=order.channel+" · "+order.phase,sender=message["author"])
            continue
        if not message.get("author"):
            continue
        step = _queue_step(site, user, row.name, message, threads) if threads else None
        if step:
            # Intermediate steps stay in the private Agent chat and project; only the newest final notice surfaces.
            if step not in QUEUE_FINAL or message.get("conversation") in finals:
                continue
            finals.add(message.get("conversation"))
        if message.get("conversation") and message.get("conversation") in bridged:
            continue
        wake_summary = message.get("conversation") == task_wake.CONVERSATION
        if wake_summary and not getattr(row, "allow_task_wake", 0):
            continue
        mention = message.get("conversation") == MATTERMOST_MENTION
        if mention and not getattr(row, "allow_mattermost_mentions", 0):
            continue
        if (message.get("conversation") or "").startswith("event-"):
            from muster_enterprise import event_watch
            if not event_watch.visible(message.get("conversation"), user, row):
                continue
        kind, name = message.get("record_type") or "", message.get("record_id") or ""
        if (kind or name) and not resolve(kind, name):
            continue
        if message.get("document_id") and not row.allow_documents:
            continue
        scheduled = bool(message.get("request_key") and message.get("orders_used"))
        if scheduled and not (row.allow_routines and row.order_skill):
            continue
        try:
            if message.get("orders_used"):
                if not (row.order_skill or message.get("document_id")) or not api.can_read_orders(row):
                    continue
                if orders is None:
                    orders = {order["name"] for order in api._visible_orders(row)}
                if not _identifiers(message["orders_used"]) <= orders:
                    continue
            if message.get("revisions_used"):
                if revisions is None:
                    revisions = api.live_revisions(row)
                if not _identifiers(message["revisions_used"]) <= revisions:
                    continue
        except (ValueError, TypeError):
            continue  # Malformed provenance cannot be safely displayed.
        title = "Mattermost mention" if mention else "Scheduled purchase order check" if scheduled else message["author"]
        event_origin = _event_origin(message.get("conversation"))
        origin = ("Mattermost mention" if mention else "Task assignment summary" if wake_summary
                  else event_origin or ("Scheduled check" if scheduled else "Agent reply"))
        detail = _detail(message["body"], mention)
        item = _item(site, user, row.name, "Agent", message, title, detail, kind, name, origin, message["author"])
        key = None
        # Authored rows with a request key are generated receipts, never legacy chat replies.
        if not kind and not name and not message.get("request_key") and origin == "Agent reply":
            if conversation in ("", None):
                item["conversation"] = "legacy"
            elif isinstance(conversation, str) and re.fullmatch(r"[0-9a-f]{64}", conversation):
                key = conversation
        pending.append((item, key))
    links = _chat_links(site, user, row.name, {key for _, key in pending if key})
    for item, key in pending:
        if key in links:
            item["conversation"] = links[key]
        yield item


def list_items(workspace):
    site, user, row = api.access(workspace, "Inbox")
    allowed = set(records.allowed(row)).intersection(records.KINDS) if row.erp_project else set()
    checked = {}

    def resolve(kind, name):
        if kind not in allowed or not name:
            return None
        key = (kind, name)
        if key not in checked:
            try:
                checked[key] = records.get(row, kind, name)
            except (frappe.PermissionError, frappe.DoesNotExistError):
                frappe.clear_last_message()
                checked[key] = None
        return checked[key]

    rows = list(_linked_events(site, user, row, allowed, resolve))
    rows.extend(_replies(site, user, row, resolve))
    rows.sort(key=lambda item: (item["creation"], item["id"]), reverse=True)
    rows = rows[:LIMIT]
    if rows:
        receipts = frappe.get_all(RECEIPT, filters={"owner": user, "name": ["in", [r["id"] for r in rows]]},
                                  fields=["name", "seen"], limit_page_length=LIMIT)
        seen = {r["name"]: str(int(r["seen"])) for r in receipts}
        for item in rows:
            item["read"] = seen.get(item["id"], item["read"])
    return dict(site_id=site.site_id, rows=rows)


def mark(workspace, item, read):
    # Never trust a previously issued id. Re-enumerate authorised, still-live targets
    # before any write. The opaque receipt key also binds workspace, site and recipient.
    if read not in ("0", "1") or not isinstance(item, str):
        api.deny()
    result = list_items(workspace)
    match = next((r for r in result["rows"] if r["id"] == item), None)
    if not match:
        api.deny()
    if match["read"] != read:
        frappe.get_doc(dict(doctype=RECEIPT, receipt_key=item, seen=int(read))).insert(
            ignore_permissions=True, ignore_if_duplicate=True)
        frappe.db.set_value(RECEIPT, item, "seen", int(read), update_modified=False)
        match["read"] = read
    return result
