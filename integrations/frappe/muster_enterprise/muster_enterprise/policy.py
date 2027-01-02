"""Site-local defaults, workspace grants and deny-only personal exceptions."""
import hashlib
import json
import frappe

from muster_enterprise import compat


def can_review_flow(user):
    """Identity eligibility only. A decision also needs the desktop grant and live workspace checks."""
    return isinstance(user, str) and user not in ("", "Guest", "Administrator")


def request_key(site, user, workspace, audience, nonce):
    return hashlib.sha256(json.dumps([site, user, workspace, audience, nonce]).encode()).hexdigest()


def restrict(row, rules):
    for rule in rules:
        if rule.disabled:
            return False
        for flag, denied in (("allow_agent", rule.deny_agent), ("private_notes", rule.deny_notes),
                             ("team_messages", rule.deny_team), ("allow_orders", rule.deny_orders),
                             ("allow_learning", rule.deny_memory), ("allow_email",getattr(rule,"deny_email",0)), ("allow_outlook",getattr(rule,"deny_outlook",0)), ("allow_gmail", rule.deny_gmail), ("allow_browser",rule.deny_browser), ("allow_inbox",rule.deny_inbox), ("allow_drawings",rule.deny_drawings), ("allow_drafts",rule.deny_drafts), ("allow_annotations",rule.deny_annotations), ("allow_mattermost",getattr(rule,"deny_mattermost",0)), ("allow_atlassian",getattr(rule,"deny_atlassian",0)), ("allow_github",rule.deny_github), ("allow_autodesk",rule.deny_autodesk),
                             ("allow_whatsapp", getattr(rule,"deny_whatsapp",0)), ("allow_drive", rule.deny_drive), ("allow_routines", rule.deny_routines), ("allow_documents", rule.deny_documents),
                             ("show_memory", getattr(rule, "deny_memory_navigation", 0)),
                             ("allow_projects", getattr(rule, "deny_projects", 0)),
                             ("allow_task_wake", getattr(rule, "deny_task_wake", 0)),
                             ("allow_mattermost_mentions", getattr(rule, "deny_mattermost_mentions", 0)),
                             ("allow_gchat", getattr(rule, "deny_gchat", 0)),
                             ("allow_event_watch", getattr(rule, "deny_event_watch", 0)),
                             ("allow_records", rule.deny_records)):
            if denied:
                setattr(row, flag, 0)
        if rule.deny_routines:
            row.resident_limit = 0
        if rule.daily_limit:
            row.daily_budget = min(row.daily_budget or 0, max(0, rule.daily_limit))
    return True


def effective(user, rows, site, groups):
    if not rows:
        return []
    from muster_enterprise.model_assignments import apply_model
    exceptions = frappe.get_all("Muster Restriction", filters={"employee": user,
        "workspace": ["in", [r.name for r in rows]]}, fields=["workspace", "disabled", "deny_agent",
        "deny_memory_navigation", "deny_projects", "deny_browser","deny_inbox","deny_drawings","deny_drafts","deny_annotations","deny_mattermost", "deny_atlassian","deny_github", "deny_autodesk", "deny_documents", "deny_records", "deny_routines", "deny_task_wake", "deny_mattermost_mentions", "deny_gchat", "deny_event_watch", "deny_email", "deny_outlook", "deny_gmail", "deny_whatsapp", "deny_drive", "deny_memory", "deny_team", "deny_orders", "deny_notes", "daily_limit"])
    result = []
    for row in rows:
        if not restrict(row, [r for r in exceptions if r.workspace == row.name]):
            continue
        from muster_enterprise import agent_tools
        agent_tools.restrict(row, site, user)
        row.allowed_hosts=[]
        row.allow_browser = bool(site.allow_browser and row.allow_browser)
        if row.allow_browser:
            approved={h.strip().lower() for h in (site.browser_hosts or "").splitlines() if h.strip()}
            row.allowed_hosts=list(dict.fromkeys(h.strip().lower() for h in (row.browser_hosts or "").splitlines()
                                      if h.strip().lower() in approved))
        row.allow_drafts=bool(site.allow_drafts and row.allow_drafts)
        row.allow_inbox=bool(site.allow_inbox and row.allow_inbox)
        row.allow_drawings=bool(site.allow_drawings and row.allow_drawings and site.allow_records and row.allow_records)
        row.allow_documents = bool(site.allow_documents and row.allow_documents)
        row.allow_annotations = bool(row.allow_documents and site.allow_annotations and row.allow_annotations)
        row.allow_records = bool(site.allow_records and row.allow_records)
        row.allow_routines = bool(site.allow_routines and row.allow_routines)
        row.allow_task_wake = bool(getattr(site, "allow_task_wake", 0) and getattr(row, "allow_task_wake", 0))
        row.allow_mattermost = bool(getattr(site, "allow_mattermost", False) and getattr(row, "allow_mattermost", False))
        if row.allow_mattermost:
            from muster_enterprise import mattermost, providers
            row.allow_mattermost = bool(mattermost.channels(site, row) and providers.configured("mattermost"))
        row.allow_mattermost_mentions = bool(getattr(site, "allow_mattermost_mentions", 0) and getattr(row, "allow_mattermost_mentions", 0) and row.allow_mattermost)
        row.allow_atlassian = bool(getattr(site,"allow_atlassian",0) and getattr(row,"allow_atlassian",0))
        if row.allow_atlassian:
            from muster_enterprise import providers
            row.allow_atlassian = providers.allowed(row,"atlassian")
        row.allow_github = bool(site.allow_github and row.allow_github)
        row.allow_autodesk = bool(site.allow_autodesk and row.allow_autodesk)
        if row.allow_github or row.allow_autodesk:
            from muster_enterprise import providers
            row.allow_github = row.allow_github and providers.allowed(row, "github")
            row.allow_autodesk = row.allow_autodesk and providers.allowed(row, "autodesk")
        row.allow_whatsapp = bool(getattr(site,"allow_whatsapp",False) and getattr(row,"allow_whatsapp",False))
        linked_whatsapp = row.allow_whatsapp
        row.allow_whatsapp_linked = bool(linked_whatsapp)
        if row.allow_whatsapp:
            from muster_enterprise import evidence
            row.allow_whatsapp = bool(evidence.mapping(site,row))
        for flag in ("allow_email","allow_outlook"):
            setattr(row,flag,bool(getattr(site,flag,0) and getattr(row,flag,0)))
        row.allow_gmail = bool(site.allow_gmail and row.allow_gmail)
        row.allow_drive = bool(site.allow_drive and row.allow_drive)
        # Granted by the administrator but waiting on the Google sign-in setup: the desktop names that step.
        row.needs_setup = []
        if row.allow_gmail or row.allow_drive:
            from muster_enterprise import google
            row.needs_setup = [key for key in ("gmail", "drive") if getattr(row, "allow_" + key) and not google.configured(key)]
            row.allow_gmail = row.allow_gmail and google.configured("Gmail")
            row.allow_drive = row.allow_drive and google.configured("Drive")
        row.allow_gchat = bool(getattr(site, "allow_gchat", 0) and getattr(row, "allow_gchat", 0))
        if row.allow_gchat:
            from muster_enterprise import google
            row.allow_gchat = google.configured("gchat")
        row.allow_event_watch = bool(getattr(site, "allow_event_watch", 0) and getattr(row, "allow_event_watch", 0)
                                     and getattr(row, "allow_inbox", 0))
        row.allow_whatsapp_event = False
        if linked_whatsapp and row.allow_event_watch and user and user not in ("Guest", "Administrator"):
            from muster_enterprise import whatsapp_events
            row.allow_whatsapp_event = whatsapp_events.eligible(user, row.name, "whatsapp") is True
        row.team_messages = bool(row.team_messages and not site.block_team)
        row.private_notes = bool(row.private_notes and not site.block_notes)
        row.allow_orders = bool(row.allow_orders and not site.block_orders)
        row.allow_agent = bool(site.allow_agents and row.allow_agent)
        row.daily_budget = min(row.daily_budget or 0, site.daily_limit or 0)
        row.allow_learning = bool(site.allow_learning and row.allow_learning and row.reviewer_group)
        row.allow_projects = bool(getattr(site, "allow_projects", 0) and getattr(row, "allow_projects", 0))
        from muster_enterprise import memory_config
        row.recall_lessons = bool(row.allow_learning and memory_config.recall_enabled(site) and row.recall_lessons)
        row.reviewer = row.allow_learning and row.reviewer_group in groups
        row.show_memory = bool(row.reviewer and getattr(site, "show_memory", 0)
                               and getattr(row, "show_memory", 0))
        from muster_enterprise import guidance
        row.industry = guidance.industry(row, site)
        row.work_function = guidance.function(row, site)
        result.append(apply_model(user, row))
    return result


def company_domain(row):
    if not row.erp_company or "erpnext" not in frappe.get_installed_apps():
        return None
    if not frappe.has_permission("Company", "read"):
        return None
    companies = frappe.get_list("Company", filters={"name": row.erp_company}, fields=["domain"],
                                limit_page_length=1)
    return companies[0].domain if companies else None


def invalidate(doc, method=None):
    import uuid
    frappe.db.after_commit.add(lambda: frappe.cache.set_value("muster:access-version", uuid.uuid4().hex))


def version():
    return compat.shared_value("muster:access-version") or "initial"
