"""Frappe owns identity, group membership and every ERP permission decision."""

import frappe
import json
from muster_enterprise import policy, records as panels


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
                          fields=["name", "enabled", "agent_avatar","agent_description","allow_annotations","workspace_title", "private_notes", "team_messages",
                                  "allow_orders", "erp_project", "user_group", "allow_learning", "reviewer_group",
                                  "industry", "erp_company", "allow_agent", "order_skill", "agent_name",
                                  "allow_browser","browser_hosts","allow_drawings","allow_drafts","allow_inbox","allow_github","github_repository","allow_autodesk","autodesk_project","autodesk_folder","allow_documents", "allow_records", "record_kinds", "allow_routines", "allow_gmail", "allow_drive", "agent_profile", "agent_instructions", "daily_budget", "recall_lessons"],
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
def home():
    site, user = member()
    return dict(site_id=site.site_id, name=site.organisation_name, user=user, workspaces=[
        dict(id=row.name, name=row.workspace_title, private=bool(row.private_notes),
             team=bool(row.team_messages), orders=can_read_orders(row), industry=row.industry,
             browser=bool(row.allowed_hosts),browser_hosts=row.allowed_hosts,drawings=row.allow_drawings, drafts=row.allow_drafts, inbox=row.allow_inbox, agent=agent_available(row), documents=bool(row.allow_documents and can_read_orders(row)),
             records=bool(types := panels.allowed(row)), record_types=types,
             agent_name=row.agent_name or "Mira", agent_avatar=row.agent_avatar or "robot",
             agent_description=row.agent_description if row.allow_agent else "", annotations=bool(row.allow_annotations and can_read_orders(row)), model=row.agent_profile if site.show_model and row.allow_agent else "",
             gmail=row.allow_gmail, drive=row.allow_drive, github=row.allow_github, autodesk=row.allow_autodesk, learning=bool(row.allow_learning), reviewer=bool(row.reviewer))
        for row in workspaces(user)
    ])


def access(workspace, visibility):
    site, user = member()
    row = next((w for w in workspaces(user) if w.name == workspace), None)
    if not row or visibility not in ("Private", "Team", "Orders", "Agent", "Learning", "Connections","Drafts","Inbox","Drawings"):
        deny()
    if visibility in ("Drafts","Inbox","Drawings") and not getattr(row,"allow_"+visibility.lower()):
        deny()
    if visibility == "Agent" and not agent_available(row):
        deny()
    if visibility == "Connections" and not (row.allow_gmail or row.allow_drive or row.allow_github or row.allow_autodesk):
        deny()
    if visibility == "Learning" and not row.allow_learning:
        deny()
    if visibility == "Private" and not row.private_notes:
        deny()
    if visibility == "Team" and not row.team_messages:
        deny()
    if visibility == "Orders" and not can_read_orders(row):
        deny()
    return site, user, row


@frappe.whitelist(methods=["POST"])
def messages(workspace: str, visibility: str):
    site, user, row = access(workspace, visibility)
    if visibility not in ("Team", "Private", "Agent"):
        deny()
    filters = {"workspace": row.name, "visibility": visibility}
    if visibility != "Team":
        filters["owner"] = user
    rows = frappe.get_all("Muster Message", filters=filters, fields=["owner", "body", "creation", "author", "document_id", "document_title", "document_format", "record_id", "record_type", "orders_used", "revisions_used"],
                          order_by="creation desc, name desc", limit_page_length=50)
    if visibility == "Agent":
        allowed_orders = allowed_revisions = permitted_types = None
        for message in rows:
            if not row.allow_documents:
                for key in ("document_id","document_title","document_format"):
                    message.pop(key,None)
            if message.get("record_type") and permitted_types is None:
                permitted_types = panels.allowed(row)
            if message.get("record_type") and message.record_type not in permitted_types:
                message.pop("record_id",None)
                message.pop("record_type",None)
            orders_used = message.pop("orders_used", None)
            revisions = message.pop("revisions_used", None)
            if orders_used:
                if allowed_orders is None:
                    allowed_orders = ({d["name"] for d in orders(workspace)["rows"]}
                                      if (row.order_skill or (message.get("document_id") and row.allow_documents)) and can_read_orders(row) else set())
                if not allowed_orders or not set(json.loads(orders_used)) <= allowed_orders:
                    for key in ("document_id","document_title","document_format"):
                        message.pop(key,None)
                    message["body"] = "This answer used records that are no longer available."
            if revisions:
                if allowed_revisions is None:
                    allowed_revisions = live_revisions(row)
                if not set(json.loads(revisions)) <= allowed_revisions:
                    message["body"] = "This answer used guidance that is no longer available."
    return dict(site_id=site.site_id, rows=rows[::-1])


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
def post(workspace: str, visibility: str, body: str, request_id: str = ""):
    site, user, row = access(workspace, visibility)
    if visibility not in ("Team", "Private", "Agent") or not body.strip() or len(body) > 4000:
        frappe.throw("Choose a conversation and write between 1 and 4,000 characters.")
    if len(request_id) > 100:
        deny()
    key = policy.request_key(site.site_id, user, workspace, visibility, request_id) if request_id else None
    if visibility == "Agent":
        from muster_enterprise import agent
        lock = policy.request_key(site.site_id, user, workspace, visibility, "budget")
        with frappe.cache.lock(lock, timeout=65, blocking_timeout=1):
            # Start a fresh snapshot after waiting for any prior turn.
            frappe.db.rollback()
            _, _, row = access(workspace, visibility)
            if not _duplicate(key, body):
                answer, units, sources = (panels.from_chat(user, row, body.strip())
                                          or agent.answer(user, row, body.strip()))
                frappe.db.rollback()
                current, account, fresh = access(workspace, visibility)
                if current.site_id != site.site_id or user != account or fresh != row:
                    deny()
                if sources.get("record_id"):
                    panels.get(fresh, sources["record_type"], sources["record_id"])
                if sources.get("orders_used"):
                    visible = {d["name"] for d in orders(workspace)["rows"]}
                    if not set(json.loads(sources["orders_used"])) <= visible:
                        deny()
                if sources.get("revisions_used") and not set(json.loads(sources["revisions_used"])) <= live_revisions(fresh):
                    deny()
                _insert(workspace, visibility, body, key)
                _insert(workspace, visibility, answer, None, row.agent_name or "Mira", units, sources)
                frappe.db.commit()
    elif not _duplicate(key, body):
        _insert(workspace, visibility, body, key)
    return messages(workspace, visibility)


def _duplicate(key, body):
    if not key:
        return False
    prior = frappe.db.get_value("Muster Message", {"request_key": key}, "body")
    if prior is not None and prior != body.strip():
        deny()
    return prior is not None


def _insert(workspace, visibility, body, key, author=None, units=0, sources=None):
    frappe.get_doc(dict(doctype="Muster Message", workspace=workspace, visibility=visibility,
                        body=body.strip(), author=author, request_key=key, units=units,
                        sent_day=frappe.utils.today(), **(sources or {}))).insert(ignore_permissions=True)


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
def available_models():
    frappe.only_for("System Manager")
    return sorted((frappe.conf.get("muster_models") or {}).keys())


@frappe.whitelist(methods=["GET", "POST"])
def summary():
    """Aggregate setup state. Never load messages, credentials or employee names."""
    frappe.only_for("System Manager")
    from muster_enterprise import providers, google
    return dict(sources={k:bool(google.configured(k) if k in ("gmail","drive") else providers.configured(k))
                         for k in ("gmail","drive","github","autodesk")}, groups=frappe.db.count("User Group"),
                workspaces=frappe.db.count("Muster Workspace", {"enabled": 1}),
                limits=frappe.db.count("Muster Restriction"),
                models=len(frappe.conf.get("muster_models") or {}),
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
            ("GitHub",row.allow_github),("Autodesk Docs",row.allow_autodesk),("Gmail", row.allow_gmail), ("Google Drive", row.allow_drive), ("Browser", bool(row.allowed_hosts)), ("Drawings",row.allow_drawings),("Inbox",row.allow_inbox),("Private drafts",row.allow_drafts),("Annotations", row.allow_annotations and can_read_orders(row)), ("Live records", bool(panels.allowed(row))), ("Documents", row.allow_documents and can_read_orders(row)),
            ("Team chat", row.team_messages), ("Private notes", row.private_notes),
            ("Purchase orders", can_read_orders(row)), ("Agent chat", agent_available(row)),
            ("Workspace memory", row.allow_learning), ("Independent review", row.reviewer),
            ("Scheduled order checks", row.allow_routines and row.order_skill and agent_available(row) and can_read_orders(row))
        ) if allowed]
    finally:
        frappe.set_user(administrator)


def _adapter(service):
    if service in ("github","autodesk"):
        from muster_enterprise import providers
        return providers
    from muster_enterprise import google
    return google


def _service(workspace, service):
    site, user, row = access(workspace, "Connections")
    if service not in ("gmail", "drive", "github", "autodesk") or not getattr(row, "allow_" + service):
        deny()
    return site, user, row


@frappe.whitelist(methods=["POST"])
def connections(workspace: str):
    from muster_enterprise import google
    site, user, row = access(workspace, "Connections")
    state = google.status(user, row)
    if row.allow_github or row.allow_autodesk:
        state.update(_adapter("github").status(user,row))
    return dict(site_id=site.site_id, rows=[
        dict(service=service, connected="yes" if state[service] else "no")
        for service in ("gmail", "drive", "github", "autodesk") if getattr(row, "allow_" + service)])


@frappe.whitelist(methods=["POST"])
def connect(workspace: str, service: str):
    _service(workspace, service)
    return _adapter(service).connect(workspace, service)


@frappe.whitelist(methods=["POST"])
def disconnect(workspace: str, service: str):
    _service(workspace, service)
    return _adapter(service).disconnect(workspace, service)


@frappe.whitelist(methods=["POST"])
def search(workspace: str, service: str, query: str):
    _service(workspace, service)
    if not query.strip() or len(query) > 200:
        deny()
    result = _adapter(service).search(workspace, service, query)
    _service(workspace, service)
    return dict(site_id=result["site_id"], rows=[dict(title=r["title"], detail=r["body"], url=r["url"])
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
    return ["Daily brief"] + [dt for dt in sorted(panels.KINDS)
                             if dt=="Project" or frappe.get_meta(dt).has_field("project")]


@frappe.whitelist(methods=["POST"])
def attachments(workspace: str, doctype: str, record: str):
    from muster_enterprise import drawings
    return drawings.files(workspace,doctype,record)


@frappe.whitelist(methods=["POST"])
def drawing(workspace: str, doctype: str, record: str, attachment: str, page: str="1", geometry: str|None=None):
    from muster_enterprise import drawings
    return drawings.read(workspace,doctype,record,attachment,page,geometry)


@frappe.whitelist(methods=["POST"])
def listDrafts(workspace: str):
    from muster_enterprise import drafts
    return drafts.list_drafts(workspace)


@frappe.whitelist(methods=["POST"])
def saveDraft(workspace: str, kind: str, title: str, recipient: str="", body: str="", remarks: str="", draft: str="", base: str=""):
    from muster_enterprise import drafts
    return drafts.save(workspace,kind,title,recipient,body,remarks,draft,base)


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
