"""Frappe owns identity, group membership and every ERP permission decision."""

import frappe
import json
import re
from muster_enterprise import guidance, policy, records as panels


def no_direct_access(doc, user=None, permission_type=None, **kwargs):
    return False


def no_direct_rows(user=None, **kwargs):
    return "1=0"


def deny():
    frappe.throw("This workspace is unavailable for your account.", frappe.PermissionError)


def settings():
    site = frappe.get_single("Muster Settings")
    if not (site.enabled and site.oauth_client and site.site_id):
        deny()
    return site


@frappe.whitelist(allow_guest=True, methods=["GET"])
def discover():
    site = settings()
    client = frappe.get_doc("OAuth Client", site.oauth_client)
    if not client.is_public_client() or client.skip_authorization:
        deny()
    mobile = frappe.get_doc("OAuth Client", site.mobile_client) if site.mobile_client else None
    mobile_id = mobile.client_id if mobile and mobile.is_public_client() and not mobile.skip_authorization else None
    mcp = bool(frappe.get_system_settings("enable_mcp") and not frappe.conf.get("disable_mcp_server"))
    return dict(version=1, mcp=mcp, mobile_client_id=mobile_id, site_id=site.site_id, client_id=client.client_id, name=site.organisation_name)


def member():
    # Frappe validates OAuth before dispatch. A Desk cookie or API key alone
    # must not grant access to Muster, even if the user belongs to the group.
    header = frappe.get_request_header("Authorization", "").split()
    if len(header) != 2 or header[0].lower() != "bearer":
        deny()
    site = settings()
    user = frappe.session.user
    if not user or user == "Guest" or not frappe.db.get_value("User", user, "enabled"):
        deny()
    # Match the live grant to this user too. Some sites also resume a Desk
    # session before resolving the Authorization header.
    grant = frappe.db.get_value("OAuth Bearer Token", header[1], ["user", "status", "expiration_time", "client"], as_dict=True)
    if (not grant or grant.user != user or grant.status != "Active" or
            not grant.expiration_time or grant.expiration_time <= frappe.utils.now_datetime()):
        deny()
    if not grant.client or grant.client not in (site.oauth_client, site.mobile_client, site.cli_client):
        deny()
    client = frappe.get_doc("OAuth Client", grant.client)
    if not client.is_public_client() or client.skip_authorization or not client.user_has_allowed_role():
        deny()
    return site, user


def workspaces(user):
    # Only the internal mapping is privileged. Never use get_all for ERP records.
    groups = frappe.get_all("User Group Member", filters={
        "user": user, "parenttype": "User Group", "parentfield": "user_group_members",
    }, pluck="parent")
    if not groups:
        return []
    rows = frappe.get_all("Muster Workspace", filters={"enabled": 1, "user_group": ["in", groups]},
                          fields=["name", "enabled", "resident_limit", "allow_admin_schedules", "team_configured", "flow_enabled", "flow_project", "flow_native", "agent_avatar","agent_description","allow_annotations","workspace_title", "private_notes", "team_messages",
                                  "allow_orders", "muster_project", "allow_project_creation", "allow_project_discussion", "allow_project_orchestration", "allow_document_assistance", "erp_project", "user_group", "show_memory", "allow_projects", "allow_learning", "reviewer_group",
                                  "industry", "work_function", "erp_company", "allow_agent", "order_skill", "agent_name",
                                  "allow_browser","browser_hosts","allow_drawings","allow_drafts","allow_inbox","allow_mattermost","mattermost_channels","allow_atlassian","atlassian_site","atlassian_project","atlassian_space","allow_github","github_repository","allow_autodesk","autodesk_project","autodesk_folder","allow_documents", "allow_records", "record_kinds", "self_service_kinds", "native_edits", "edit_guidance", "allow_routines", "allow_task_wake", "allow_mattermost_mentions", "allow_gchat", "allow_event_watch", "allow_whatsapp", "whatsapp_groups", "allow_email", "allow_outlook", "allow_gmail", "allow_drive", "allow_context_files","chat_access","agent_profile", "agent_instructions", "daily_budget", "recall_lessons"],
                          order_by="workspace_title asc")
    return policy.effective(user, rows, settings(), groups)


def can_read_orders(row):
    return bool(row.allow_orders and row.erp_project and "erpnext" in frappe.get_installed_apps()
                and frappe.has_permission("Purchase Order", "read")
                and frappe.has_permission("Project", "read")
                and frappe.get_list("Project", filters={"name": row.erp_project}, limit_page_length=1))


def agent_available(row):
    from muster_enterprise.agent import profile
    return bool(row.allow_agent and profile(row) is not None and
                ((row.agent_profile and row.daily_budget > 0) or
                 (not row.agent_profile and ((row.allow_learning and row.recall_lessons)
                  or (row.order_skill and can_read_orders(row))))))


@frappe.whitelist(methods=["GET", "POST"])
def access_version():
    from muster_enterprise.device_sync import marker
    site, user = member()
    return dict(site_id=site.site_id, rows=[dict(version=policy.version(), sync=marker(user))])


@frappe.whitelist(methods=["GET","POST"])
def home():
    from muster_enterprise import branding, native_flow, always_on
    from muster_enterprise.projects import assigned
    site, user = member()
    from muster_enterprise.device_sync import marker
    return dict(version=policy.version(), sync=marker(user), site_id=site.site_id, name=site.organisation_name, user=user,
                labels=branding.labels(site), team_widgets=branding.team_widgets(site),
                frontend=branding.frontend(site), can_review_flow=policy.can_review_flow(user), workspaces=[
        dict(id=row.name, name=row.workspace_title, private=bool(row.private_notes),
             resident_limit=resident["limit"], resident_remaining=resident["remaining"], residents=resident["agents"],
             mail_origin=_adapter("email").origin(user,row) if getattr(row,"allow_email",0) else "",
             implementation_room=bool(getattr(row,"team_configured",0) and row.allow_projects and row.flow_enabled
                                      and getattr(row, "flow_project", None) and not row.erp_project
                                      and row.allow_records and row.allow_agent and project_flags(row)["project_orchestration"]),
             **project_flags(row),
             native_flow=native_flow.visible(row, user),
             memory_navigation=bool(row.show_memory), projects=bool(assigned(row)), project_catalog=bool(row.allow_projects),
             team=bool(row.team_messages), orders=can_read_orders(row), industry=row.industry, work_function=guidance.function(row),
             browser=bool(row.allowed_hosts),browser_hosts=row.allowed_hosts,drawings=row.allow_drawings, drafts=row.allow_drafts, inbox=row.allow_inbox, agent=agent_available(row), documents=bool(row.allow_documents and project_flags(row)["document_assistance"] and can_read_orders(row)),
             records=bool(types := panels.allowed(row)), record_types=types,
             files=bool(row.allow_agent and row.allow_context_files and row.agent_profile),
             chat_access=row.chat_access or "workspace",agent_name=row.agent_name or "Agent", agent_avatar=row.agent_avatar or "robot",
             agent_description=row.agent_description if row.allow_agent else "", annotations=bool(row.allow_annotations and can_read_orders(row)), model=row.agent_profile if site.show_model and row.allow_agent else "",
             mattermost=bool(getattr(row,"allow_mattermost",False)),
             mattermost_origin=frappe.conf.get("muster_mattermost_origin") if getattr(row,"allow_mattermost",False) else "",
             whatsapp=bool(getattr(row,"allow_whatsapp",False)), email=bool(getattr(row,"allow_email",0)), outlook=bool(getattr(row,"allow_outlook",0)), gmail=row.allow_gmail, drive=row.allow_drive, gchat=_gchat(row), atlassian=bool(getattr(row,"allow_atlassian",0)), github=row.allow_github, autodesk=row.allow_autodesk, learning=bool(row.show_memory), reviewer=bool(row.show_memory and row.reviewer))
        for row in workspaces(user)
        for resident in [always_on.status(site,user,row)]
    ])


PROJECT_FLAGS = dict(project_creation=False, project_discussion=True, project_orchestration=True,
                     document_assistance=True)


def project_flags(row):
    # Existing workspaces keep their grants until an administrator narrows them.
    result = {key: default if getattr(row, "allow_" + key, None) is None else bool(getattr(row, "allow_" + key))
              for key, default in PROJECT_FLAGS.items()}
    result["project_creation"] = bool(result["project_creation"] and getattr(row, "allow_projects", False))
    return result


def _gchat(row):
    from muster_enterprise import google
    return bool(getattr(row, "allow_gchat", False) and google.configured("gchat"))


def access(workspace, visibility):
    site, user = member()
    row = next((w for w in workspaces(user) if w.name == workspace), None)
    if not row or visibility not in ("Resident","Private", "Team", "Orders", "Agent", "Learning", "Connections","Drafts","Inbox","Drawings"):
        deny()
    if visibility in ("Drafts","Inbox","Drawings") and not getattr(row,"allow_"+visibility.lower()):
        deny()
    if visibility in ("Agent","Resident") and not agent_available(row):
        deny()
    if visibility == "Connections" and not (getattr(row,"allow_mattermost",False) or getattr(row,"allow_whatsapp",False) or getattr(row,"allow_email",0) or getattr(row,"allow_outlook",0) or row.allow_gmail or row.allow_drive or getattr(row,"allow_atlassian",0) or row.allow_github or row.allow_autodesk or _gchat(row)):
        deny()
    if visibility == "Learning" and not row.show_memory:
        deny()
    if visibility == "Private" and not row.private_notes:
        deny()
    if visibility == "Team" and not row.team_messages:
        deny()
    if visibility == "Orders" and not can_read_orders(row):
        deny()
    return site, user, row


AVATARS = frozenset(("axolotl", "bear", "cat", "dog", "frog", "monster", "mushroom", "panda",
                     "penguin", "robot", "sun", "whale"))
CHAT_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def _thread(site, user, workspace, conversation):
    if conversation in ("", "legacy"):
        return ""
    if not isinstance(conversation, str) or not CHAT_ID.fullmatch(conversation):
        deny()
    # A client identifier is never a lookup capability. The same UUID chosen
    # independently by two employees yields two disjoint private threads.
    return policy.request_key(site.site_id, user, workspace, "Chat", conversation)


def _agent_messages(user, workspace, thread, fields, limit, oldest=False):
    filters = {"workspace": workspace, "visibility": "Agent", "owner": user,
               "conversation": thread or ["is", "not set"]}
    # Before threading, scheduled answers were the only rows with both a
    # request key and an assistant author. Keep them in Inbox, never in chat.
    legacy = {"author": ["is", "not set"], "request_key": ["is", "not set"]} if not thread else None
    return frappe.get_all("Muster Message", filters=filters, or_filters=legacy, fields=fields,
                          order_by="creation asc, name asc" if oldest else "creation desc, name desc",
                          limit_page_length=limit)


def _title(body):
    text = " ".join(body.split())
    return text if len(text) <= 72 else text[:71].rstrip() + "…"


def _avatar(row):
    return row.agent_avatar if row.agent_avatar in AVATARS else "robot"


def _touch_chat(site, user, row, conversation, thread, body, avatar):
    scope = dict(workspace=row.name, site_id=site.site_id, conversation=conversation, chat_key=thread)
    existing = frappe.db.get_value("Muster Chat", dict(scope, owner=user), "name", for_update=True)
    now = frappe.utils.now_datetime()
    if existing:
        frappe.db.set_value("Muster Chat", existing, {"last_turn": now})
    else:
        frappe.get_doc(dict(doctype="Muster Chat", **scope, chat_title=_title(body), last_turn=now,
                            avatar=avatar or _avatar(row))).insert(ignore_permissions=True)


BRIDGE_PREFIX = "Mattermost · "
CHAT_FIELDS = ["name", "site_id", "owner", "workspace", "chat_title", "chat_key", "conversation"]
BRIDGE_DROP = ("record_id", "record_type", "document_id", "document_title", "document_format",
               "orders_used", "revisions_used", "review_workspace")


def _bridge_title(chat):
    return str(chat.get("chat_title") or "").startswith(BRIDGE_PREFIX)


def _chat_visible(user, workspace, chat):
    from muster_enterprise import thread_history
    try:
        if thread_history.is_bridge(chat):
            return thread_history.allowed(user, workspace, chat) is True
    except Exception:
        frappe.clear_last_message()
        return False
    return not _bridge_title(chat)


def _thread_chats(site, user, workspace, thread):
    if not thread:
        return []
    return frappe.get_all("Muster Chat", filters=dict(owner=user, workspace=workspace, site_id=site.site_id,
                                                      chat_key=thread), fields=CHAT_FIELDS, limit_page_length=0) or []


def _bridge_chats(site, user, workspace, thread):
    from muster_enterprise import thread_history
    found = _thread_chats(site, user, workspace, thread)
    from muster_enterprise import order_history
    scoped = order_history.project(site,user,workspace,found)
    if len(scoped)!=len(found):
        deny()
    if not all(_chat_visible(user, workspace, chat) for chat in found):
        deny()
    try:
        return [c for c in found if thread_history.is_bridge(c)]
    except Exception:
        frappe.clear_last_message()
        deny()


def _is_bridge_thread(site, user, workspace, thread):
    from muster_enterprise import thread_history
    try:
        return any(_bridge_title(c) or thread_history.is_bridge(c)
                   for c in _thread_chats(site, user, workspace, thread))
    except Exception:
        frappe.clear_last_message()
        return True


def _granted_row(item):
    return bool(item and item.enabled and item.allow_records and item.allow_agent and item.allow_inbox)


def _bridge_read_route(user, row, alias):
    """Read-only revalidation of a scoped bridge route for an interactive, already authenticated reader."""
    from muster_enterprise import thread_actions
    if not user or user == "Guest" or getattr(frappe.session, "user", None) != user:
        return None
    if not isinstance(alias, str) or not thread_actions.ALIAS.fullmatch(alias):
        return None
    conf = (frappe.conf or {}).get("muster_thread_projects")
    if not isinstance(conf, dict) or conf.get("enabled") is not True or not isinstance(conf.get("routes"), list):
        return None
    routes = [r for r in conf["routes"] if isinstance(r, dict) and r.get("employee") == user]
    mine = [r for r in routes if r.get("from_workspace") == row.name]
    named = [r for r in routes if isinstance(r.get("alias"), str)
             and r["alias"].casefold() == alias.casefold()]
    if len(mine) != 1 or len(named) != 1 or mine[0] is not named[0]:
        return None
    configured, target = mine[0].get("alias"), mine[0].get("workspace")
    if not thread_actions.ALIAS.fullmatch(configured):
        return None
    if not isinstance(target, str) or not target or target == row.name:
        return None
    rows = {r.name: r for r in workspaces(user) or []}
    origin, dest = rows.get(row.name), rows.get(target)
    if not _granted_row(origin) or not _granted_row(dest) or not dest.erp_project:
        return None
    members = frappe.get_all("User Group Member", filters={
        "parent": dest.user_group, "parenttype": "User Group", "parentfield": "user_group_members"},
        pluck="user") if dest.user_group else []
    if sorted(m for m in members or [] if m) != [user]:
        return None
    return dest


def _bridge_task(user, row, request, reply):
    """Attachment fields for a bridged reply: None for no attachment, False to hide the pair."""
    from muster_enterprise import thread_actions, thread_history
    text, answer = (request or {}).get("body"), (reply or {}).get("body")
    if not isinstance(text, str) or not isinstance(answer, str):
        return None
    ids = set(thread_history.TASK_ID.findall(text))
    if len(ids) != 1:
        return None
    name = ids.pop()
    target, project = row, row.erp_project or None
    scoped = thread_actions._scoped(text)
    if scoped:
        target = _bridge_read_route(user, row, scoped["alias"])
        if not target:
            return False
        project = target.erp_project
    elif re.search(r"@muster\s+in\s", text, re.I):
        return False
    try:
        if "Task" not in (panels.allowed(target) or []):
            return False
        if target is not row and frappe.has_permission("Task", "read", doc=name, user=user) is not True:
            return False
        doc = panels.load(target, "Task", name)
    except Exception:
        frappe.clear_last_message()
        return False
    if doc.get("name") != name or str(doc.get("status") or "").casefold() in thread_actions.INACTIVE:
        return False
    if project and doc.get("project") != project:
        return False
    if target is not row:
        if set(thread_history.TASK_ID.findall(answer)) != {name}:
            return None
        return dict(record_type="Task", record_id=name, review_workspace=target.name)
    if name not in set(thread_history.TASK_ID.findall(answer)):
        return None
    return dict(record_type="Task", record_id=name)


def _bridge_messages(user, row, rows):
    from muster_enterprise import thread_history
    result, request = [], None
    for message in rows:
        if not message.get("author"):
            request = message
            result.append(message)
            continue
        if message.get("author") != thread_history.AUTHOR:
            continue
        for key in BRIDGE_DROP:
            message.pop(key, None)
        task = _bridge_task(user, row, request, message)
        if task is False:
            if request is not None and request in result:
                result.remove(request)
            request = None
            continue
        if task:
            message.update(task)
        request = None
        result.append(message)
    return result


@frappe.whitelist(methods=["POST"])
def chats(workspace: str):
    from muster_enterprise import chat_actions
    site, user, row = access(workspace, "Agent")
    found = frappe.get_all("Muster Chat", filters=dict(owner=user, workspace=workspace, site_id=site.site_id),
                           fields=["last_turn", "avatar", *CHAT_FIELDS, *chat_actions.list_fields()],
                           order_by="last_turn desc", limit_page_length=0)
    from muster_enterprise import order_history
    found = order_history.project(site,user,workspace,found)
    found = [c for c in found if _chat_visible(user, workspace, c)]
    generated = chat_actions.projected(user, workspace)
    result = [dict(id=c.conversation, **chat_actions.display(c, generated), updated=str(c.last_turn),
                   avatar=c.avatar if c.avatar in AVATARS else _avatar(row)) for c in found]
    last = _agent_messages(user, workspace, "", ["creation"], 1)
    if last:
        first = _agent_messages(user, workspace, "", ["author", "body"], 1, oldest=True)[0]
        result.append(dict(id="legacy", title="Earlier chat" if first.author else _title(first.body),
                           updated=str(last[0].creation), avatar=_avatar(row), archived="0", editable="0"))
        result.sort(key=lambda c: c["updated"], reverse=True)
    return dict(site_id=site.site_id, rows=result)


@frappe.whitelist(methods=["POST"])
def chat_action(workspace: str, conversation: str, action: str, title: str = ""):
    from muster_enterprise import chat_actions
    return chat_actions.change(workspace, conversation, action, title)


@frappe.whitelist(methods=["POST"])
def messages(workspace: str, visibility: str, conversation: str = "", receipt: str = ""):
    site, user, row = access(workspace, visibility)
    fields = ["owner", "body", "creation", "author", "document_id", "document_title", "document_format",
              "record_id", "record_type", "orders_used", "revisions_used"]
    if visibility != "Agent":
        if visibility not in ("Team", "Private") or conversation:
            deny()
        filters = {"workspace": row.name, "visibility": visibility}
        if visibility == "Private":
            filters["owner"] = user
        if receipt:
            if visibility != "Team" or len(receipt) > 100:
                deny()
            fields.append("request_key")
        rows = frappe.get_all("Muster Message", filters=filters, fields=fields,
                              order_by="creation desc, name desc", limit_page_length=50)
        if receipt:
            key = policy.request_key(site.site_id, user, row.name, "Team", receipt)
            for item in rows:
                if item.pop("request_key", None) == key and item["owner"] == user and not item.get("author"):
                    from muster_enterprise import discussion
                    reply_key = policy.request_key(site.site_id, user, row.name, "Team", [key, "reply"])
                    waiting = (getattr(row, "allow_agent", False) and discussion.directed(row, item["body"])
                               and not frappe.db.exists("Muster Message", {"request_key": reply_key}))
                    item["delivery"] = "waiting" if waiting else "sent"
        return dict(site_id=site.site_id, rows=rows[::-1])

    thread = _thread(site, user, workspace, conversation)
    bridge = _bridge_chats(site, user, workspace, thread)
    rows = _agent_messages(user, workspace, thread, fields, 50)
    if bridge:
        return _chat_result(site, user, row, _bridge_messages(user, row, rows[::-1]))
    allowed_orders = allowed_revisions = None
    checked = {}
    for message in rows:
        document = bool(message.get("document_id"))
        if not row.allow_documents:
            for key in ("document_id", "document_title", "document_format"):
                message.pop(key, None)
        target = message.get("record_type"), message.get("record_id")
        if any(target):
            if target not in checked:
                try:
                    checked[target] = bool(all(target) and panels.get(row, *target))
                except (frappe.PermissionError, frappe.DoesNotExistError):
                    checked[target] = False
            if not checked[target]:
                message.pop("record_id", None)
                message.pop("record_type", None)
                message["body"] = "This answer used records that are no longer available."
        orders_used = message.pop("orders_used", None)
        revisions = message.pop("revisions_used", None)
        if orders_used:
            if allowed_orders is None:
                allowed_orders = {d["name"] for d in _visible_orders(row)} if can_read_orders(row) else set()
            if (not (row.order_skill or (document and row.allow_documents)) or not allowed_orders
                    or not set(json.loads(orders_used)) <= allowed_orders):
                for key in ("document_id", "document_title", "document_format"):
                    message.pop(key, None)
                message["body"] = "This answer used records that are no longer available."
        if revisions:
            if allowed_revisions is None:
                allowed_revisions = live_revisions(row)
            if not set(json.loads(revisions)) <= allowed_revisions:
                message["body"] = "This answer used guidance that is no longer available."
    return _chat_result(site, user, row, rows[::-1])


def _chat_result(site, user, row, rows):
    """An optional display snapshot. Admission still checks the ledger under the turn lock."""
    result = dict(site_id=site.site_id, rows=rows)
    try:
        from muster_enterprise.agent import consumed_units
        day = frappe.utils.today()
        limit = row.daily_budget
        used = consumed_units(user, row.name)
        if (type(limit) is int and limit >= 0 and type(used) is int and used >= 0
                and isinstance(day, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", day)
                and day == frappe.utils.today()):
            result["budget"] = dict(used=used, limit=limit, day=day)
    except Exception:
        # The read may follow a committed post. Never turn an unavailable estimate into a failed send.
        pass
    return result


def live_revisions(row):
    from muster_enterprise import learning
    if not row.allow_learning or not row.recall_lessons:
        return set()
    docs = frappe.get_all(learning.LESSON, filters={"workspace":row.name, "status":"Approved",
                          "is_current":1},fields=learning.FIELDS,limit_page_length=100)
    try:
        return {d.revision for d in docs if learning._eligible(d, row)}
    except OSError:
        return set()


@frappe.whitelist(methods=["POST"])
def post(workspace: str, visibility: str, body: str, request_id: str = "",
         conversation: str = "", avatar: str = "", files: str = "", access_mode: str = "",
         record_type: str = "", record: str = "", device_tools: str = "", document_action: str = ""):
    site, user, row = access(workspace, visibility)
    if document_action and (document_action != "draft" or visibility != "Agent" or access_mode != "read-only"
                            or not row.allow_drafts or not project_flags(row)["document_assistance"] or device_tools):
        deny()
    device_tool = None
    if device_tools:
        from muster_enterprise import device_tools as device
        if (visibility != "Agent" or device_tools not in ("computer","browser") or files or record_type or record
                or not CHAT_ID.fullmatch(conversation) or not device.REQUEST.fullmatch(request_id)):
            deny()
    if visibility not in ("Team", "Private", "Agent") or not body.strip() or len(body) > 4000:
        frappe.throw("Choose a conversation and write between 1 and 4,000 characters.")
    if (len(request_id) > 100 or (visibility != "Agent" and (conversation or avatar))
            or (avatar and avatar not in AVATARS)):
        deny()
    thread = _thread(site, user, workspace, conversation)
    if thread and _is_bridge_thread(site, user, workspace, thread):
        deny()
    from muster_enterprise import composer
    if (files or access_mode or record_type or record) and visibility!="Agent":
        deny()
    if (record_type or record) and (not record_type or not record or files or len(record_type)>100
                                    or len(record)>140 or record_type=="Daily brief"):
        deny()
    if files and (not thread or not getattr(row,"allow_context_files",False) or not row.agent_profile or not getattr(frappe.local,"mcp_request",None)):
        deny()
    nonce = [thread, request_id] if thread else request_id
    key = policy.request_key(site.site_id, user, workspace, visibility, nonce) if request_id else None
    from muster_enterprise import discussion
    if visibility == "Team" and getattr(row, "allow_agent", False) and (target := discussion.directed(row, body)):
        discussion.reply(site, user, row, body.strip(), key, target)
    elif visibility == "Agent":
        from muster_enterprise import agent
        lock = policy.request_key(site.site_id, user, workspace, visibility, "budget")
        with frappe.cache.lock(lock, timeout=65, blocking_timeout=1):
            # Start a fresh snapshot after waiting for any prior turn.
            frappe.db.rollback()
            current, account, row = access(workspace, visibility)
            if current.site_id != site.site_id or account != user:
                deny()
            mode = composer.mode(getattr(row,"chat_access",None),access_mode)
            if files and (not row.allow_context_files or not row.agent_profile):
                deny()
            names, excerpts = composer.read(files) if files else ([], "")
            selected = {}
            if record_type:
                if not row.agent_profile:
                    deny()
                excerpts = _record_excerpt(row, record_type, record)
                selected = {"record_type": record_type, "record_id": record}
            shown = body.strip() + ("\n\n📎 " + " · ".join(names) if names else "")
            if device_tools:
                scope = device.authorize(workspace,device_tools,mode)
                if scope[0].site_id != site.site_id or scope[1] != user:
                    deny()
            if not _duplicate(key, shown):
                # Preserve an exact historical receipt, but never run new work in an archive.
                from muster_enterprise.chat_actions import require_active
                require_active(site, user, workspace, conversation, thread)
                if device_tools:
                    answer, units, sources = agent.answer(user,row,body.strip(),conversation=thread,
                                                          flow_mode=mode,device_tools=device_tools)
                elif excerpts:
                    answer, units, sources = agent.answer(user,row,body.strip(),conversation=thread,attachments=excerpts)
                    sources = {**sources, **selected}
                elif mode=="read-only" and panels.intent(body):
                    answer,units,sources="This chat is read only. Change access to prepare a draft.",0,{}
                else:
                    answer, units, sources = (panels.from_chat(user, row, body.strip())
                                              or agent.answer(user, row, body.strip(), conversation=thread, flow_mode=mode))
                frappe.db.rollback()
                current, account, fresh = access(workspace, visibility)
                if current.site_id != site.site_id or user != account or fresh != row:
                    deny()
                require_active(current, account, workspace, conversation, thread, lock=True)
                if device_tools:
                    checked = device.authorize(workspace,device_tools,mode)
                    if checked[0].site_id != site.site_id or checked[1] != user or checked[4] != scope[4]:
                        deny()
                    if isinstance(answer, dict):
                        device_tool = device.proposal(checked,device_tools,answer,conversation,request_id)
                        answer = {"computer": "A computer action needs your approval. Nothing has run yet.",
                                  "read_page": "Review the active page before sharing text in a follow-up.",
                                  "open_url": "I requested that the work browser open the page.",
                                  "search": "I requested a search in the work browser."}[device_tool["action"]]
                elif isinstance(answer, dict):
                    from muster_enterprise import flow_chat
                    answer = flow_chat.finish(fresh, answer, mode, key)
                if sources.get("record_id"):
                    panels.get(fresh, sources["record_type"], sources["record_id"])
                if sources.get("orders_used"):
                    visible = {d["name"] for d in orders(workspace)["rows"]}
                    if not set(json.loads(sources["orders_used"])) <= visible:
                        deny()
                if sources.get("revisions_used") and not set(json.loads(sources["revisions_used"])) <= live_revisions(fresh):
                    deny()
                if thread:
                    _touch_chat(site, user, row, conversation, thread, body, avatar)
                _insert(workspace, visibility, shown, key, sources=selected, conversation=thread)
                _insert(workspace, visibility, answer, None, row.agent_name or "Agent", units, sources, thread)
                frappe.db.commit()
    elif not _duplicate(key, body):
        _insert(workspace, visibility, body, key)
    result = messages(workspace, visibility, conversation)
    if device_tool:
        result["device_tool"] = device_tool
    return result


def _record_excerpt(row, kind, name):
    """Server-loaded, permission-filtered display values only. Client text is never record content."""
    from muster_enterprise import evidence
    shown = panels.get(row, kind, name)
    lines = [f"{label}: {value}" for label, value in json.loads(shown["values"])]
    if shown.get("status"):
        lines.insert(0, f"Status: {shown['status']}")
    return evidence.reference(f"{kind} {name}", "\n".join(lines))


def _duplicate(key, body):
    if not key:
        return False
    prior = frappe.db.get_value("Muster Message", {"request_key": key}, "body")
    if prior is not None and prior != body.strip():
        deny()
    return prior is not None


def _insert(workspace, visibility, body, key, author=None, units=0, sources=None, conversation=""):
    frappe.get_doc(dict(doctype="Muster Message", workspace=workspace, visibility=visibility,
                        body=body.strip(), author=author, request_key=key, units=units,
                        sent_day=frappe.utils.today(), conversation=conversation, **(sources or {}))).insert(ignore_permissions=True)


@frappe.whitelist(methods=["POST"])
def project(workspace: str, start: str = "0", task: str = "", project: str = ""):
    from muster_enterprise.projects import board
    return board(workspace, start, task, project)


@frappe.whitelist(methods=["POST"])
def project_catalog(workspace: str):
    from muster_enterprise.projects import catalog
    return catalog(workspace)


@frappe.whitelist(methods=["POST"])
def project_messages(workspace: str, project: str, receipt: str = ""):
    from muster_enterprise import project_messages as room
    return room.history(workspace, project, receipt)


@frappe.whitelist(methods=["POST"])
def project_message(workspace: str, project: str, body: str, request_id: str):
    from muster_enterprise import project_messages as room
    return room.post(workspace, project, body, request_id)


@frappe.whitelist(methods=["POST"])
def project_create(workspace: str, title: str, audience: str, request_id: str, tasks: str = ""):
    from muster_enterprise.projects import create
    return create(workspace, title, audience, request_id, tasks)


def _granted(workspace, flag):
    site, user = member()
    row = next((w for w in workspaces(user) if w.name == workspace), None)
    if not row or not project_flags(row)[flag]:
        deny()
    return row


@frappe.whitelist(methods=["POST"])
def project_priority(workspace: str, task: str, base: str, priority: str):
    from muster_enterprise.projects import change_priority
    return change_priority(workspace, task, base, priority)


@frappe.whitelist(methods=["POST"])
def orders(workspace: str):
    site, _, row = access(workspace, "Orders")
    return dict(site_id=site.site_id, rows=_visible_orders(row))


def _visible_orders(row):
    filters = {"project":row.erp_project}
    if row.erp_company:
        filters["company"] = row.erp_company
    rows = frappe.get_list("Purchase Order", filters=filters, fields=["name", "status", "transaction_date"],
                           order_by="transaction_date desc", limit_page_length=50)
    return rows


@frappe.whitelist(methods=["POST"])
def order(workspace: str, order: str):
    site, _, row = access(workspace, "Orders")
    doc = frappe.get_doc("Purchase Order", order)
    doc.check_permission("read")
    if doc.project != row.erp_project or (row.erp_company and row.erp_company != doc.company):
        deny()
    doc.apply_fieldlevel_read_permissions()
    fields = ["name", "status", "transaction_date", "project", "supplier", "currency", "grand_total"]
    return dict(site_id=site.site_id, rows=[{k:str(doc.get(k) if doc.get(k) is not None else "") for k in fields}])


def _lessons(site, result):
    return dict(site_id=site.site_id, rows=[dict(id=r["lesson"], title=r["body"][:60], body=r["body"],
        reason=r["reason"], status=r["status"], base=r["base"], previous=r["prior"], owner=r["author"],
        publication=r["publication"]) for r in result["rows"]])


@frappe.whitelist(methods=["POST"])
def lessons(workspace: str):
    from muster_enterprise import learning
    site, user, row = access(workspace, "Learning")
    return _lessons(site, learning.list_lessons(user, row))


@frappe.whitelist(methods=["POST"])
def propose(workspace: str, body: str, reason: str, lesson: str = "", base: str = ""):
    from muster_enterprise import learning
    site, user, row = access(workspace, "Learning")
    return _lessons(site, learning.propose(user, row, body, reason, lesson, base))


@frappe.whitelist(methods=["POST"])
def review(workspace: str, lesson: str, decision: str, base: str):
    from muster_enterprise import learning
    site, user, row = access(workspace, "Learning")
    return _lessons(site, learning.review(user, row, lesson, decision.lower(), base))


@frappe.whitelist(methods=["GET", "POST"])
def available_models(workspace: str = ""):
    frappe.only_for("System Manager")
    from muster_enterprise.assigned_models import available
    return available(workspace or None)


@frappe.whitelist(methods=["GET", "POST"])
def summary():
    """Aggregate setup state. Never load messages, credentials or employee names."""
    frappe.only_for("System Manager")
    from muster_enterprise import providers, google
    return dict(sources={k:bool(google.configured(k) if k in ("gmail","drive") else providers.configured(k))
                         for k in ("gmail","drive","github","autodesk","mattermost","atlassian")}, groups=frappe.db.count("User Group"),
                workspaces=frappe.db.count("Muster Workspace", {"enabled": 1}),
                limits=frappe.db.count("Muster Restriction"),
                models=len(available_models()),
                pending=frappe.db.count("Muster Publication", {"status": "Failed"}))


@frappe.whitelist(methods=["POST"])
def check_access(workspace: str, employee: str):
    """Evaluate only non-content capabilities in a new Frappe identity context."""
    frappe.only_for("System Manager")
    if not frappe.db.get_value("User", employee, "enabled") or employee == "Guest":
        return []
    administrator = frappe.session.user
    try:
        frappe.set_user(employee)
        site = frappe.get_single("Muster Settings")
        if not site.enabled or not frappe.get_doc("OAuth Client", site.oauth_client).user_has_allowed_role():
            return []
        row = next((r for r in workspaces(employee) if r.name == workspace), None)
        if not row:
            return []
        return [label for label, allowed in (
            ("Mattermost",getattr(row,"allow_mattermost",False)),("GitHub",row.allow_github),("Autodesk Docs",row.allow_autodesk),("Gmail", row.allow_gmail), ("Google Drive", row.allow_drive), ("Browser", bool(row.allowed_hosts)), ("Drawings",row.allow_drawings),("Inbox",row.allow_inbox),("Private drafts",row.allow_drafts),("Annotations", row.allow_annotations and can_read_orders(row)), ("Live records", bool(panels.allowed(row))), ("Documents", row.allow_documents and can_read_orders(row)),
            ("Team chat", row.team_messages), ("Private notes", row.private_notes),
            ("Purchase orders", can_read_orders(row)), ("Agent chat", agent_available(row)),
            ("Workspace memory", row.allow_learning), ("Independent review", row.reviewer),
            ("Scheduled order checks", row.allow_routines and row.order_skill and agent_available(row) and can_read_orders(row))
        ) if allowed]
    finally:
        frappe.set_user(administrator)


def _adapter(service):
    if service in ("email","outlook"):
        from muster_enterprise import mailbox
        return mailbox
    if service in ("github","autodesk","mattermost","atlassian"):
        from muster_enterprise import providers
        return providers
    from muster_enterprise import google
    return google


def _service(workspace, service):
    site, user, row = access(workspace, "Connections")
    if service not in ("atlassian","email","outlook","gmail", "drive", "gchat", "github", "autodesk", "mattermost") or not getattr(row, "allow_" + service, False):
        deny()
    if service == "gchat" and not _gchat(row):
        deny()
    return site, user, row


@frappe.whitelist(methods=["POST"])
def connections(workspace: str):
    from muster_enterprise import google
    site, user, row = access(workspace, "Connections")
    state = google.status(user, row)
    if getattr(row,"allow_email",0) or getattr(row,"allow_outlook",0):
        state.update(_adapter("email").status(user,row))
    state["whatsapp"] = bool(getattr(row,"allow_whatsapp",False))
    state["gchat"] = bool(_gchat(row) and state.get("gchat"))
    if row.allow_github or row.allow_autodesk or getattr(row,"allow_atlassian",0) or getattr(row, "allow_mattermost", False):
        state.update(_adapter("github").status(user,row))
    rows = []
    for service in ("atlassian","email","outlook","gmail","drive","gchat","github","autodesk","whatsapp","mattermost"):
        if not (_gchat(row) if service=="gchat" else getattr(row,"allow_"+service,False)):
            continue
        if service == "gmail" and google.configured("gmail"):
            accounts = google.mailboxes(site,user,row.name)
            primary = next((r for r in accounts if r["primary"]=="yes"), None)
            rows.append(primary or dict(service="gmail",connected="no"))
            rows.extend(r for r in accounts if r["primary"]=="no")
            if primary and len(accounts)<10:
                rows.append(dict(service="gmail",connected="no",account="new"))
        else:
            rows.append(dict(service=service,connected="yes" if state[service] else "no"))
    return dict(site_id=site.site_id, rows=rows)


@frappe.whitelist(methods=["POST"])
def connect(workspace: str, service: str, account: str = ""):
    _service(workspace, service)
    if account:
        if service != "gmail":
            deny()
        return _adapter(service).connect(workspace, service, account)
    return _adapter(service).connect(workspace, service)


@frappe.whitelist(methods=["POST"])
def disconnect(workspace: str, service: str, account: str = ""):
    _service(workspace, service)
    if account:
        if service != "gmail":
            deny()
        return _adapter(service).disconnect(workspace, service, account)
    return _adapter(service).disconnect(workspace, service)


@frappe.whitelist(methods=["POST"])
def search(workspace: str, service: str, query: str, account: str = ""):
    if account and service != "gmail":
        deny()
    from muster_enterprise import evidence
    if service in ("mattermost", "gchat"):
        deny()
    if service == "whatsapp":
        site,user,row = access(workspace,"Connections")
        return dict(site_id=site.site_id, rows=evidence.messages(site,user,row,query))
    _service(workspace, service)
    if not query.strip() or len(query) > 200:
        deny()
    result = _adapter(service).search(workspace, service, query, **({"account": account} if account else {}))
    _service(workspace, service)
    if service in ("email","outlook"):
        return dict(site_id=result["site_id"],rows=[dict(title=evidence.text(r["title"]),
            detail=evidence.text(r["detail"],500),url=frappe.utils.get_url(r["url"])) for r in result["rows"]])
    return dict(site_id=result["site_id"], rows=[dict(title=evidence.text(r["title"]), detail=evidence.text(r["body"],500), url=r["url"])
                                                 for r in result["rows"]])


@frappe.whitelist(methods=["POST"])
def records(workspace: str, doctype: str, query: str = ""):
    site, user = member()
    row = next((r for r in workspaces(user) if r.name == workspace), None)
    if not row:
        deny()
    return dict(site_id=site.site_id, rows=panels.listing(row, doctype, query))


@frappe.whitelist(methods=["POST"])
def record(workspace: str, record: str, doctype: str):
    site, user = member()
    row = next((r for r in workspaces(user) if r.name == workspace), None)
    if not row:
        deny()
    return dict(site_id=site.site_id, rows=[panels.get(row, doctype, record)])


@frappe.whitelist(methods=["POST"])
def prepare(workspace: str, order: str, kind: str):
    from muster_enterprise import documents
    return documents.prepare(workspace, order, kind)


@frappe.whitelist(methods=["POST"])
def document(workspace: str, document: str, format: str = "preview", edits: str=""):
    from muster_enterprise import documents
    return documents.document(workspace, document, format, edits)


@frappe.whitelist(methods=["GET", "POST"])
def memory_overview():
    from muster_enterprise import memory_config
    frappe.only_for("System Manager")
    site = frappe.get_single("Muster Settings")
    return dict(profiles=sorted(memory_config.profiles()), selected=site.memory_profile or memory_config.DEFAULT,
                awaiting=frappe.db.count("Muster Lesson", {"status":"Pending","is_current":1}),
                pending=frappe.db.count("Muster Publication", {"status":"Pending"}),
                indexed=frappe.db.count("Muster Publication", {"status":"Available"}),
                failed=frappe.db.count("Muster Publication", {"status":"Failed"}))


@frappe.whitelist(methods=["POST"])
def check_memory():
    from muster_enterprise import memory_config
    frappe.only_for("System Manager")
    try:
        return dict(available=memory_config.check_service())
    except (OSError, ValueError, TypeError, AttributeError):
        return dict(available=False)


@frappe.whitelist(methods=["POST"])
def annotations(workspace: str, document: str):
    from muster_enterprise import notes
    return notes.annotations(workspace, document)


@frappe.whitelist(methods=["POST"])
def annotate(workspace: str, document: str, anchor: str, body: str, format: str):
    from muster_enterprise import notes
    return notes.annotate(workspace, document, anchor, body, format)


@frappe.whitelist(methods=["POST"])
def deleteAnnotation(workspace: str, document: str, note: str):
    from muster_enterprise import notes
    return notes.delete_annotation(workspace, document, note)


@frappe.whitelist(methods=["GET", "POST"])
def record_types():
    frappe.only_for("System Manager")
    if "erpnext" not in frappe.get_installed_apps():
        return []
    from muster_enterprise.site_records import choices
    return ["Daily brief", "Project", *[dt for dt in choices() if dt != "Project"]]


@frappe.whitelist(methods=["POST"])
def edit_choices(doctype: str):
    frappe.only_for("System Manager")
    from muster_enterprise.site_records import eligible, editable_candidates
    if not eligible(doctype):
        return []
    return [dict(key=f.fieldname, label=frappe._(f.label))
            for f in editable_candidates(frappe.get_meta(doctype))]


@frappe.whitelist(methods=["POST"])
def update_record(workspace: str, doctype: str, record: str, base: str, edits: str):
    from muster_enterprise.site_records import update
    site, user = member()
    row = next((r for r in workspaces(user) if r.name == workspace), None)
    if not row:
        deny()
    return dict(site_id=site.site_id, rows=[update(row, doctype, record, base, edits)])


@frappe.whitelist(methods=["POST"])
def attachments(workspace: str, doctype: str, record: str):
    from muster_enterprise import drawings
    return drawings.files(workspace,doctype,record)


@frappe.whitelist(methods=["POST"])
def drawing(workspace: str, doctype: str, record: str, attachment: str, page: str="1", geometry: str|None=None):
    from muster_enterprise import drawings
    return drawings.read(workspace,doctype,record,attachment,page,geometry)


@frappe.whitelist(methods=["POST"])
def listDrafts(workspace: str, project: str=""):
    from muster_enterprise import drafts
    return drafts.list_drafts(workspace, project)


@frappe.whitelist(methods=["POST"])
def saveDraft(workspace: str, kind: str, title: str, recipient: str="", body: str="", remarks: str="", draft: str="", base: str="", project: str=""):
    from muster_enterprise import drafts
    return drafts.save(workspace,kind,title,recipient,body,remarks,draft,base,project)


@frappe.whitelist(methods=["POST"])
def loadDraft(workspace: str,draft: str,revision: str=""):
    from muster_enterprise import drafts
    return drafts.load(workspace,draft,revision)


@frappe.whitelist(methods=["POST"])
def draftHistory(workspace: str,draft: str):
    from muster_enterprise import drafts
    return drafts.history(workspace,draft)


@frappe.whitelist(methods=["POST"])
def exportDraft(workspace: str,draft: str,revision: str,format: str):
    from muster_enterprise import office
    return office.export(workspace,draft,revision,format)


@frappe.whitelist(methods=["POST"])
def inbox(workspace: str):
    from muster_enterprise.inbox import list_items
    return list_items(workspace)


@frappe.whitelist(methods=["POST"])
def mark(workspace: str,item: str,read: str):
    from muster_enterprise.inbox import mark as change
    return change(workspace,item,read)


@frappe.whitelist(methods=["POST"])
def cad_versions(workspace: str, item: str):
    from muster_enterprise import providers
    _service(workspace, "autodesk")
    return providers.versions(workspace,item)


@frappe.whitelist(methods=["POST"])
def mattermost_read(workspace: str, channel: str = "", root: str = "", before: str = ""):
    from muster_enterprise import mattermost
    return mattermost.request(workspace, channel, root, before=before)


@frappe.whitelist(methods=["POST"])
def mattermost_send(workspace: str, channel: str, body: str, root: str = "", nonce: str = ""):
    from muster_enterprise import mattermost
    if not body:
        deny()
    return mattermost.request(workspace, channel, root, body, nonce=nonce)


@frappe.whitelist(methods=["POST"])
def start_task(workspace: str, record: str, base: str):
    from muster_enterprise.task_transition import start
    site, user = member()
    row = next((r for r in workspaces(user) if r.name == workspace), None)
    if not row:
        deny()
    return dict(site_id=site.site_id, rows=[start(row, user, workspace, record, base)])


@frappe.whitelist(methods=["POST"])
def inbox_task(workspace: str, item: str, target: str = "", title: str = "", start: str = "0"):
    from muster_enterprise import inbox_task as flow
    return flow.run(workspace, item, target, title, start)


@frappe.whitelist(methods=["POST"])
def project_run(workspace: str, task: str, project: str = ""):
    _granted(workspace, "project_orchestration")
    from muster_enterprise import project_runs
    return project_runs.dashboard(workspace, task, *([project] if project else []))


@frappe.whitelist(methods=["POST"])
def project_room(workspace: str, project: str = ""):
    grant = _granted(workspace, "project_orchestration")
    from muster_enterprise import project_room as room
    result = room.room(workspace, *([project] if project else []))
    if not project_flags(grant)["project_discussion"]:
        result["rows"] = [r for r in result["rows"] if r.get("kind") not in ("event", "capability")]
    return result


@frappe.whitelist(methods=["POST"])
def project_work(workspace: str, work: str, action: str, reason: str = "", project: str = ""):
    """The owner's Retry, Cancel or Approve on one stuck or held item, from the Orchestrator tab."""
    _granted(workspace, "project_orchestration")
    if action not in ("retry", "cancel", "approve"):
        deny()
    from muster_enterprise import oversight
    oversight.act(work, action, reason, desk=False, workspace=workspace)
    return project_room(workspace, project)


# Desk controls for the "Needs attention" report: a project lead or a System Manager only.
@frappe.whitelist(methods=["POST"])
def delegation_retry(work: str, reason: str = ""):
    from muster_enterprise import oversight
    return oversight.act(work, "retry", reason)


@frappe.whitelist(methods=["POST"])
def delegation_resume(work: str, reason: str = ""):
    from muster_enterprise import oversight
    return oversight.act(work, "resume", reason)


@frappe.whitelist(methods=["POST"])
def delegation_cancel(work: str, reason: str = ""):
    from muster_enterprise import oversight
    return oversight.act(work, "cancel", reason)


@frappe.whitelist(methods=["POST"])
def delegation_review(work: str, verdict: str, note: str = ""):
    if verdict not in ("approve", "return"):
        frappe.throw("Choose approve or return.")
    from muster_enterprise import oversight
    return oversight.act(work, verdict, note)


@frappe.whitelist(methods=["POST"])
def project_direct(workspace: str, task: str, body: str, request_id: str, recipient: str = "", project: str = ""):
    _granted(workspace, "project_orchestration")
    _granted(workspace, "project_discussion")
    from muster_enterprise import project_requests
    return project_requests.submit(workspace, task, body, request_id, recipient, *([project] if project else []))


@frappe.whitelist(methods=["POST"])
def skills(workspace: str):
    from muster_enterprise.skills import catalog
    return catalog(workspace)


@frappe.whitelist(methods=["POST"])
def computer_step(workspace: str, prompt: str, screen: str, request_id: str, conversation: str):
    # Omit transient fields from Frappe's form-based error and request diagnostics.
    frappe.local.form_dict.pop("prompt", None)
    frappe.local.form_dict.pop("screen", None)
    from muster_enterprise.device_tools import step
    return step(workspace, prompt, screen, request_id, conversation)


@frappe.whitelist(methods=["POST"])
def flow_catalog(workspace: str):
    from muster_enterprise import flow_bridge
    return flow_bridge.catalog(workspace)


@frappe.whitelist(methods=["POST"])
def flow_invoke(workspace: str, tool: str, arguments: dict, request_id: str):
    from muster_enterprise import flow_bridge
    return flow_bridge.invoke(workspace, tool, arguments, request_id)


@frappe.whitelist(methods=["POST"])
def flow_pending(workspace: str):
    from muster_enterprise import flow_bridge
    return flow_bridge.decisions(workspace)


@frappe.whitelist(methods=["POST"])
def flow_decide(workspace: str, request_id: str, decision: str):
    from muster_enterprise import flow_bridge
    return flow_bridge.decisions(workspace, request_id, decision)


@frappe.whitelist(methods=["POST"])
def flow_prepare_document(workspace: str, file: str, session_id: str):
    _granted(workspace, "document_assistance")
    from muster_enterprise import flow_bridge
    return flow_bridge.prepare_document(workspace, file, session_id)


@frappe.whitelist(methods=["POST"])
def flow_receipt(workspace: str, request_id: str):
    from muster_enterprise import flow_bridge
    return flow_bridge.receipt(workspace, request_id)


@frappe.whitelist(methods=["POST"])
def flow_interact(workspace: str, action: str, flow_session: str = "", prompt: str = "", request_id: str = "",
                  challenge: str = "", screen: str = "", decision: str = "", password: str = ""):
    from muster_enterprise import native_flow
    return native_flow.interact(workspace, action, flow_session, prompt, request_id, challenge, screen, decision, password)

# Private employee schedules. Never accept a user, project or model from the client.
@frappe.whitelist(methods=["POST"])
def createResident(workspace: str, name: str, avatar: str, task: str, interval: str):
    from muster_enterprise import always_on
    always_on.create(workspace,name,avatar,task,interval)
    return home()


@frappe.whitelist(methods=["POST"])
def changeResident(workspace: str, agent: str, action: str):
    from muster_enterprise import always_on
    always_on.change(workspace,agent,action)
    return home()


@frappe.whitelist(methods=["POST", "GET"])
def residentTurns(workspace: str, agent: str):
    from muster_enterprise import always_on
    return always_on.turns(workspace,agent)


@frappe.whitelist(methods=["POST"])
def residentSend(workspace: str, agent: str, body: str, request_id: str):
    from muster_enterprise import always_on
    return always_on.send(workspace,agent,body,request_id)


@frappe.whitelist(methods=["POST"])
def fileReview(workspace: str, kind: str, reference: str, revision: str = "",
               base: str = "", pins: str | None = None):
    from muster_enterprise.file_pins import review
    return review(workspace, kind, reference, revision, base, pins)
