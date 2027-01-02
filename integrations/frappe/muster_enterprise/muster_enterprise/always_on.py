"""Private, scheduled employee tasks. No resident process, tool bridge or stored credentials."""
from copy import copy
from datetime import timedelta
import json

import frappe
from muster_enterprise import agent, api, policy

AGENT = "Muster Resident Agent"
TURN = "Muster Resident Turn"
FIELDS = ["name", "owner", "site_id", "workspace", "agent_name", "avatar", "task", "interval_hours",
          "paused", "deleted", "next_check", "modified"]
AVATARS = frozenset("frog cat monster penguin sun panda axolotl robot bear dog whale mushroom".split())


def _text(value, maximum):
    if not isinstance(value, str) or not value.strip() or len(value) > maximum:
        api.deny()
    return value.strip()


def _limits(site, user, row):
    total = max(0, int(getattr(site,"resident_limit",0) or 0))
    local = max(0, int(getattr(row,"resident_limit",0) or 0))
    if (getattr(row,"chat_access",None) == "read-only" or not total or not local or not user or user == "Guest" or user != frappe.session.user
            or (user == "Administrator" and (getattr(row, "allow_admin_schedules", 0) != 1
                or not row.agent_profile or getattr(row, "read_only", False)))
            or not site.enabled or not site.allow_agents or not api.agent_available(row)):
        return 0, 0
    exceptions = frappe.get_all("Muster Restriction", filters={"employee": user, "workspace": row.name},
                                fields=["resident_limit"])
    for rule in exceptions:
        if rule.resident_limit is not None and int(rule.resident_limit) != -1:
            local = min(local, max(0, int(rule.resident_limit)))
    return min(total,100), min(total, local,100)


def _scope(site, user, row):
    return dict(site_id=site.site_id, owner=user, workspace=row.name)


def _slots(site, user, row):
    total, limit = _limits(site, user, row)
    if not limit:
        return 0, 0, [], set()
    # One owner-wide order keeps the oldest slots active after a quota reduction.
    # Pausing is not deletion and must not free a slot.
    owned = frappe.get_all(AGENT, filters=dict(owner=user, site_id=site.site_id, deleted=0),
                           fields=FIELDS, order_by="creation asc, name asc", limit_page_length=0)
    local = [job for job in owned if job.workspace == row.name]
    available = max(0, min(total - len(owned), limit - len(local)))
    active = {job.name for job in owned[:total]} & {job.name for job in local[:limit]}
    return limit, available, local, active


def status(site, user, row):
    limit, remaining, jobs, active = _slots(site, user, row)
    return dict(limit=limit, remaining=remaining, agents=[
        dict(id=job.name, name=job.agent_name, avatar=job.avatar, task=job.task,
             interval=str(job.interval_hours), next_check=str(job.next_check), paused=bool(job.paused or job.name not in active), updated=str(job.modified))
        for job in jobs])


def _owner_lock(site, user):
    key = policy.request_key(site.site_id, user, "resident", "allocation", "all-workspaces")
    return frappe.cache.lock(key, timeout=30, blocking_timeout=5)


def _fresh(site, user, workspace):
    current, account, row = api.access(workspace, "Resident")
    if current.site_id != site.site_id or user != account or user != frappe.session.user:
        api.deny()
    return current, account, row


def create(workspace, name, avatar, task, interval):
    name, task = _text(name, 80), _text(task, 2000)
    if (not isinstance(avatar, str) or avatar not in AVATARS or not str(interval).isascii()
            or not str(interval).isdigit() or len(str(interval)) > 3 or not 1 <= int(interval) <= 168):
        api.deny()
    site, user, _ = api.access(workspace, "Resident")
    with _owner_lock(site, user):
        frappe.db.rollback()
        site, user, row = _fresh(site, user, workspace)
        if not _slots(site, user, row)[1]:
            api.deny()
        frappe.get_doc(dict(doctype=AGENT, site_id=site.site_id, workspace=workspace,
                            agent_name=name, avatar=avatar, task=task, interval_hours=int(interval),
                            paused=0, deleted=0, next_check=frappe.utils.now_datetime())).insert(ignore_permissions=True)
        frappe.db.commit()
        return status(site, user, row)


def _owned(site, user, row, name, *, running=False, lock=False):
    name = _text(name, 140)
    limit, _, _, active = _slots(site, user, row)
    if not limit:
        api.deny()
    job = frappe.db.get_value(AGENT, dict(_scope(site, user, row), name=name, deleted=0),
                               FIELDS, as_dict=True, for_update=lock)
    if not job or (running and (job.paused or job.name not in active)):
        api.deny()
    return job


def change(workspace, agent, action):
    if action not in ("pause", "resume", "delete"):
        api.deny()
    site, user, _ = api.access(workspace, "Resident")
    with _owner_lock(site, user):
        frappe.db.rollback()
        site, user, row = _fresh(site, user, workspace)
        job = _owned(site, user, row, agent, lock=True)
        values = {"paused": 1}
        if action == "resume":
            if job.name not in _slots(site, user, row)[3]:
                api.deny()
            values.update(paused=0, next_check=frappe.utils.now_datetime())
        elif action == "delete":
            # Preserve only usage accounting so deletion cannot reset the shared daily budget.
            values.update(deleted=1, agent_name="Deleted", task="Deleted", avatar="robot")
            frappe.db.set_value(TURN, dict(_scope(site, user, row), agent=job.name),
                                dict(body="Deleted", author="", orders_used=None, revisions_used=None,
                                     request_key=None))
        frappe.db.set_value(AGENT, job.name, values)
        frappe.db.commit()
        return status(site, user, row)


def _visible(row, sources, cache):
    if sources.get("orders_used"):
        if not row.order_skill or not api.can_read_orders(row):
            return False
        if "orders" not in cache:
            cache["orders"] = {d["name"] for d in api._visible_orders(row)}
        if not set(json.loads(sources["orders_used"])) <= cache["orders"]:
            return False
    if sources.get("revisions_used"):
        if "lessons" not in cache:
            cache["lessons"] = api.live_revisions(row)
        if not set(json.loads(sources["revisions_used"])) <= cache["lessons"]:
            return False
    return True


def turns(workspace, agent):
    site, user, row = api.access(workspace, "Resident")
    job = _owned(site, user, row, agent)
    rows = frappe.get_all(TURN, filters=dict(_scope(site, user, row), agent=job.name),
                          fields=["owner", "body", "author", "creation", "orders_used", "revisions_used"],
                          order_by="creation desc, name desc", limit_page_length=50)
    cache = {}
    return dict(site_id=site.site_id, rows=[
        dict(owner=user, body=item.body if _visible(row, item, cache) else "This source is no longer available.",
             author=item.author or "", creation=str(item.creation)) for item in rows[::-1]])


def _scheduled_access(site, user, workspace):
    current = api.settings()
    if (not user or user == "Guest" or user != frappe.session.user or current.site_id != site.site_id
            or not frappe.db.get_value("User", user, "enabled")):
        api.deny()
    client = frappe.get_doc("OAuth Client", current.oauth_client)
    if not client.is_public_client() or client.skip_authorization or not client.user_has_allowed_role():
        api.deny()
    row = next((w for w in api.workspaces(user) if w.name == workspace), None)
    if not row or not api.agent_available(row):
        api.deny()
    return current, user, row


def _execute(site, user, workspace, name, *, body=None, nonce=None, due=None):
    access = _scheduled_access if due is not None else _fresh
    # Same lock as ordinary chats. Hold it through the commit, not just model inference.
    budget = policy.request_key(site.site_id, user, workspace, "Agent", "budget")
    with frappe.cache.lock(budget, timeout=65, blocking_timeout=1):
        frappe.db.rollback()
        site, user, row = access(site, user, workspace)
        job = _owned(site, user, row, name, running=True)
        if due is not None and (job.next_check != due or due > frappe.utils.now_datetime()):
            return
        key = policy.request_key(site.site_id, user, workspace, "Resident",
                                 [job.name, "scheduled" if due is not None else "chat", str(due or nonce)])
        scope = dict(_scope(site, user, row), agent=job.name)
        prior = frappe.db.get_value(TURN, dict(scope, request_key=key), "body")
        if prior is not None:
            if body is not None and prior != body:
                api.deny()
            return
        prompt = "Assigned task: " + job.task
        if body is not None:
            prompt += "\nEmployee: " + body
        # The only model path is the operator-configured workspace profile. Never load normal chat history.
        context = row
        if user == "Administrator":
            context = copy(row)
            context.order_skill = context.allow_learning = context.recall_lessons = False
        answer, units, sources = agent.answer(user, context, prompt, conversation=None)
        frappe.db.rollback()
        current, _, fresh = access(site, user, workspace)
        final = _owned(current, user, fresh, name, running=True, lock=True)
        if (fresh != row or final.modified != job.modified or final.next_check != job.next_check
                or not _visible(fresh, sources, {}) or not 0 <= units
                or units and agent.consumed_units(user, workspace) + units > int(fresh.daily_budget or 0)):
            api.deny()
        day = frappe.utils.today()
        if body is not None:
            frappe.get_doc(dict(doctype=TURN, **scope, body=body, request_key=key,
                                sent_day=day, units=0)).insert(ignore_permissions=True)
        frappe.get_doc(dict(doctype=TURN, **scope, body=_text(answer, 4000), author=job.agent_name,
                            request_key=key if body is None else None, sent_day=day, units=units,
                            orders_used=sources.get("orders_used"), revisions_used=sources.get("revisions_used"))
                       ).insert(ignore_permissions=True)
        if due is not None:
            frappe.publish_realtime("muster_inbox", {}, user=user, after_commit=True)
            frappe.db.set_value(AGENT, name, {"next_check": frappe.utils.now_datetime()
                                             + timedelta(hours=int(final.interval_hours))})
        frappe.db.commit()


def send(workspace, agent, body, request_id):
    site, user, _ = api.access(workspace, "Resident")
    _execute(site, user, workspace, agent, body=_text(body, 4000), nonce=_text(request_id, 100))
    return turns(workspace, agent)


def dispatch():
    site = frappe.get_single("Muster Settings")
    if not site.enabled or not site.allow_agents or int(getattr(site,"resident_limit",0) or 0) <= 0:
        return
    due = frappe.get_all(AGENT, filters=dict(site_id=site.site_id, deleted=0, paused=0,
                                            next_check=["<=", frappe.utils.now_datetime()]),
                         order_by="next_check asc, name asc", pluck="name", limit_page_length=100)
    for name in due:
        frappe.enqueue("muster_enterprise.always_on.run", name=name, job_id="muster-resident-" + name,
                       deduplicate=True, enqueue_after_commit=True)


def run(name):
    ref = frappe.db.get_value(AGENT, {"name": name, "deleted": 0, "paused": 0},
                              ["owner", "site_id", "workspace", "next_check"], as_dict=True)
    if not ref or ref.next_check > frappe.utils.now_datetime():
        return
    actor = frappe.session.user
    guard = dict(name=name, owner=ref.owner, workspace=ref.workspace, site_id=ref.site_id,
                 next_check=ref.next_check, deleted=0)
    try:
        frappe.set_user(ref.owner)
        _execute(ref, ref.owner, ref.workspace, name, due=ref.next_check)
        frappe.cache.delete_value(BACKOFF + name)
    except frappe.PermissionError:
        frappe.db.rollback()
        frappe.clear_last_message()
        # A withdrawn grant must not leave a hot loop in the site scheduler. A spent daily budget also lands
        # here (pause, not defer: unchanged), so say so where an administrator can see it.
        frappe.db.set_value(AGENT, guard, {"paused": 1})
        frappe.db.commit()
        _note("Resident %s for %s in workspace %s was paused: an access or daily-budget check failed. It stays "
              "paused until the employee resumes it." % (name, ref.owner, ref.workspace))
    except Exception:
        # A provider outage or a busy budget lock: retry later with a bounded backoff instead of on every tick.
        frappe.db.rollback()
        frappe.clear_last_message()
        delay, failures = _backoff(name)
        frappe.db.set_value(AGENT, guard, {"next_check": frappe.utils.now_datetime() + timedelta(seconds=delay)})
        frappe.db.commit()
        if failures == 1:
            _note("Resident %s for %s in workspace %s could not run (the model or provider may be unavailable). "
                  "It retries with backoff, at most every %d hours." % (name, ref.owner, ref.workspace,
                                                                       BACKOFF_MAX // 3600))
    finally:
        frappe.set_user(actor)


BACKOFF, BACKOFF_BASE, BACKOFF_MAX = "muster:resident-backoff:", 300, 6 * 3600


def _backoff(name):
    try:
        failures = int(frappe.cache.get_value(BACKOFF + name) or 0) + 1
    except (TypeError, ValueError):
        failures = 1
    frappe.cache.set_value(BACKOFF + name, failures, expires_in_sec=2 * BACKOFF_MAX)
    return min(BACKOFF_BASE * 2 ** min(failures - 1, 10), BACKOFF_MAX), failures


def _note(message):
    """A content-free Error Log entry an administrator can see in Desk. Never includes task or reply text."""
    try:
        frappe.log_error(title="Muster resident needs attention", message=message, defer_insert=True)
    except Exception:
        pass
