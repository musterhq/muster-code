"""Interactive Flow turns owned by one employee on one site. No bearer or daemon token goes to the renderer."""

import hashlib
import json
import re
import secrets

import frappe

from muster_enterprise import agent, api, flow_bridge, policy

RUN = "Muster Native Run"
CLIENT = {"read_screen", "request_secret"}
DAEMON = {"read", "grep", "subagent", "web_search", "web_fetch"}


def narrow(cfg, allowed):
    """Constrain the daemon before it receives the prompt, including children."""
    cfg["tools"] = [t for t in cfg.get("tools", []) if t in allowed and t in DAEMON]
    cfg["extension_tools"] = [t for t in cfg.get("extension_tools", []) if t in allowed]
    cfg["client_tools"] = [
        c for c in cfg.get("client_tools", []) if c["function"]["name"] in allowed & CLIENT
    ]
    names = {item["function"]["name"] for item in cfg["client_tools"]}
    cfg["confirm_tools"] = sorted(set(cfg["tools"] + cfg["extension_tools"]) | (names & {"request_secret"}))


def _scope(workspace, user):
    from frappe.flow.tools.builtins import tool_call_name

    site, _, row, linked, slugs = flow_bridge._authorized(api.settings(), user, workspace)
    doc = frappe.get_doc("Muster Workspace", workspace)
    if not (
        doc.flow_enabled
        and doc.flow_native
        and api.agent_available(row)
        and frappe.db.get_value("User", user, "enabled")
    ):
        api.deny()
    selected = {t.tool for t in linked.tools if t.tool in slugs}
    allowed = {tool_call_name(t) for t in selected if t.startswith("frappe/") and linked.has_tool(t)}
    allowed &= DAEMON | CLIENT
    allowed.update(t for t in linked.extension_tools() if t in selected and row.chat_access != "read-only")
    targets = {line.strip() for line in (doc.flow_secret_fields or "").splitlines() if line.strip()}
    if not targets or not doc.flow_allow_changes or row.chat_access == "read-only":
        allowed.discard("request_secret")
    if row.chat_access == "read-only":
        allowed.discard("subagent")
    if not allowed:
        api.deny()
    children = []
    if "subagent" in allowed:
        from muster_enterprise import thread_flow

        for entry in linked.sub_agents:
            if frappe.db.get_value("Flow Agent", entry.agent, "enabled"):
                child = thread_flow._agent(entry.agent, user)
                children.append((child.name, child.model, str(child.modified)))
    state = [
        site.site_id,
        user,
        workspace,
        linked.name,
        str(linked.modified),
        linked.model,
        children,
        sorted(allowed),
        sorted(targets),
        row.chat_access,
        doc.flow_native_budget,
    ]
    return row, linked, allowed, targets, hashlib.sha256(json.dumps(state).encode()).hexdigest()


def visible(row, user):
    if not (getattr(row, "flow_enabled", 0) and getattr(row, "flow_native", 0)):
        return False
    try:
        return bool(_scope(row.name, user))
    except (frappe.PermissionError, frappe.DoesNotExistError, frappe.ValidationError):
        frappe.clear_last_message()
        return False


def _owner(sid, lock=False):
    if not isinstance(sid, str) or not 1 <= len(sid) <= 140:
        api.deny()
    row = frappe.db.get_value(
        RUN,
        {"flow_session": sid},
        ["employee", "workspace", "agent", "policy_hash", "flow_session"],
        as_dict=True,
        for_update=lock,
    )
    if not row:
        api.deny()
    return row


def _live(run):
    row, linked, allowed, targets, fingerprint = _scope(run.workspace, run.employee)
    session = frappe.get_doc("Flow Session", run.flow_session)
    if (
        fingerprint != run.policy_hash
        or session.owner != run.employee
        or session.agent != linked.name
        or session.approval_mode != "Ask"
        or session.model != linked.model
        or not session.has_permission("write")
    ):
        api.deny()
    return session, allowed, targets


def _flow_json():
    """Flow 16 stores JSON arrays as text in its Python documents. On PostgreSQL the driver
    otherwise decodes them as lists, which Flow cannot reload when resuming a paused turn.
    Scope the decoders to this request's cursor and never change the global type registry.
    """
    if frappe.db.db_type == "postgres":
        from psycopg2.extras import register_default_json, register_default_jsonb

        cursor = frappe.db._cursor
        register_default_json(cursor, loads=str)
        register_default_jsonb(cursor, loads=str)


def _slot(sid):
    return "muster:screen:" + sid


def _destination(args, targets):
    from frappe.flow.tools.builtins import secret_field_refusal

    kind, name, field = (args.get(k) for k in ("doctype", "name", "fieldname"))
    if not all(isinstance(v, str) and 0 < len(v) <= 140 for v in (kind, name, field)):
        api.deny()
    if f"{kind}.{field}" not in targets or secret_field_refusal(kind, name, field):
        api.deny()
    return f"{kind} · {name} · {field}"


@frappe.whitelist(allow_guest=True, methods=["POST"])
def callback(callback_type: str, **payload):
    """The tenant's native daemon authenticates here using Frappe's callback credential."""
    from frappe.flow.daemon import callback as hooks

    hooks._authenticate()
    payload.pop("cmd", None)
    sid = payload.get("session_id")
    run = _owner(sid)
    _flow_json()
    if callback_type == "run_ended":
        return hooks.run_ended_callback(**payload)
    if callback_type != "tool" or payload.get("tool") not in CLIENT:
        api.deny()
    old = frappe.session.user
    try:
        frappe.set_user(run.employee)
        session, allowed, targets = _live(run)
        name = payload["tool"]
        if name not in allowed or (payload.get("user_context") or {}).get("agent") not in (
            None,
            session.agent,
        ):
            api.deny()
        if name == "request_secret":
            _destination(payload.get("args") or {}, targets)
        if name == "read_screen" and payload.get("mode") == "execute":
            token = payload.get("result_token")
            if not token:
                api.deny()
            # The desktop polls a per-call challenge. Do not broadcast the token to other open tabs.
            key = _slot(sid)
            with frappe.cache.lock(key + ":lock", timeout=5):
                if frappe.cache.get_value(key, use_local_cache=False):
                    return hooks._error("Another screen request is waiting.")
                frappe.cache.set_value(
                    key, {"nonce": secrets.token_hex(16), "token": token}, expires_in_sec=115
                )
            return {"pending": True, "timeout": 120}
        return hooks.tool_callback(**payload)
    finally:
        frappe.set_user(old)


def _create(workspace, user, prompt, request_id):
    from frappe.flow.daemon import lifecycle
    from frappe.flow.daemon.client import DaemonClient
    from muster_enterprise import thread_flow

    if not re.fullmatch(r"[a-f0-9-]{36}", request_id) or not 0 < len(prompt.strip()) <= 4000:
        api.deny()
    site = api.settings()
    key = policy.request_key(site.site_id, user, workspace, "NativeFlow", request_id)
    from muster_enterprise import budget
    with budget.hold(site.site_id, user, workspace, timeout=65, blocking_timeout=2):
        frappe.db.rollback()
        row, linked, allowed, _, fingerprint = _scope(workspace, user)
        prior = frappe.db.get_value(RUN, key, "flow_session")
        if prior:
            existing = frappe.db.get_value("Flow Run", {"session": prior}, "input", order_by="creation desc")
            if existing != prompt.strip():
                api.deny()
            return prior
        if not frappe.has_permission("Flow Session", "create"):
            api.deny()
        limit = int(frappe.db.get_value("Muster Workspace", workspace, "flow_native_budget") or 0)
        if limit <= 0:
            return None
        try:
            # The daemon reports no usage back, so the whole turn allowance stays charged.
            spend = budget.reserve(user, row, budget.CHAT, {"model": linked.model}, 0, limit,
                                   source="native flow")
        except budget.Exhausted:
            return None
        budget.settle(spend, None)
        session = frappe.get_doc(
            dict(
                doctype="Flow Session",
                agent=linked.name,
                model=linked.model,
                title=prompt.strip()[:90],
                source="Manual",
                approval_mode="Ask",
            )
        ).insert()
        config = session.server_config()
        narrow(config, allowed)
        children = []
        if "subagent" in allowed:
            for child in config.get("subagents", []):
                thread_flow._agent(child["name"], user)
                narrow(child, allowed - CLIENT - {"subagent"})
                children.append(child)
        config.update(
            subagents=children,
            suggest_replies=False,
            callback_url=lifecycle.callback_url().rsplit("frappe.flow.", 1)[0]
            + "muster_enterprise.native_flow.callback",
            token_budget=min(limit, config.get("token_budget") or limit),
        )
        frappe.get_doc(
            dict(
                doctype=RUN,
                request_key=key,
                employee=user,
                workspace=workspace,
                flow_session=session.name,
                agent=linked.name,
                policy_hash=fingerprint,
                units=limit,
                sent_day=frappe.utils.today(),
            )
        ).insert(ignore_permissions=True)
        with DaemonClient.for_site() as client:
            client.create_session(config)
        frappe.db.commit()
        session.chat(prompt.strip())
        frappe.db.commit()
        return session.name


def pending(events):
    outstanding = {}
    for event in events:
        if event.get("type") == "tool_result":
            outstanding.pop(event.get("tool_call_id"), None)
        elif event.get("type") == "approval_required":
            for call in event.get("calls", []):
                outstanding[call["id"]] = (event["seq"], call)
    return list(outstanding.values())


def history(events):
    """Use recorded outcomes for denials and secrets, regardless of the next model message."""
    output = []
    withhold = False
    for event in events:
        kind = event.get("type")
        if event.get("subagent_id"):
            continue
        if kind == "user_message":
            withhold = False
            output.append({"kind": "user", "body": str(event.get("content", ""))[:4000]})
        elif kind == "assistant_message" and not withhold:
            for item in event.get("content") or []:
                if isinstance(item, dict) and item.get("type") == "text":
                    text = re.sub(r"\n+\[subagent_id: [^\]\n]+\]", "", str(item.get("text", ""))).strip()
                    if output and output[-1]["kind"] == "tool" and text.removeprefix("Result: ") == output[-1]["body"]:
                        continue
                    if text:
                        output.append({"kind": "answer", "body": text[:8000]})
        elif kind == "tool_result":
            name = event.get("name", "")
            body = str(event.get("content", ""))
            failed = bool(event.get("is_error"))
            try:
                value = json.loads(body)
            except (ValueError, TypeError):
                value = None
            if isinstance(value, dict) and value.get("status") == "denied":
                body, failed = "Declined. The tool did not run.", True
            elif name == "request_secret":
                saved = isinstance(value, dict) and value.get("saved") is True and not failed
                body, failed = ("Saved in Frappe", False) if saved else ("No save confirmed.", True)
            elif name == "read_screen" and not failed:
                body = "Shared the text you reviewed."
            elif name == "subagent":
                body = body.split("\n[subagent_id:")[0].strip()
            elif failed and "interrupted before" in body:
                body = "Stopped before a result was received."
            withhold = withhold or failed or name == "request_secret"
            output.append({"kind": "error" if failed else "tool", "name": name, "body": body[:2400]})
        elif kind == "run_ended" and event.get("reason") in ("error", "failed", "budget"):
            output.append(
                {
                    "kind": "error",
                    "name": "Run stopped",
                    "body": "Check the Flow provider and remaining allowance.",
                }
            )
    return output[-60:]


def _challenge(sid, seq, call):
    return hashlib.sha256(json.dumps([sid, seq, call["id"], call["name"]]).encode()).hexdigest()


def check_challenge(actual, expected):
    if not actual or not expected or actual != expected:
        raise frappe.PermissionError("This request is no longer active.")


def _card(sid, seq, call, targets):
    name = call["name"]
    args = call.get("args") or {}
    key = f"muster:answered:{sid}:{seq}:{call['id']}"
    return dict(
        name=name,
        id=_challenge(sid, seq, call),
        seq=seq,
        saved=bool(frappe.cache.get_value(key, use_local_cache=False)),
        detail=_destination(args, targets)
        if name == "request_secret"
        else json.dumps(args, ensure_ascii=False)[:4000],
        reason=(str(args.get("reason", ""))[:240] if name == "request_secret" else ""),
    )


def interact(
    workspace, action, sid="", prompt="", request_id="", challenge="", screen="", decision="", password=""
):
    from frappe.flow.daemon.client import DaemonClient
    from frappe.flow.api import api as native

    site, user = api.member()
    flow_bridge._desktop(site)
    _flow_json()
    if action == "start":
        sid = _create(workspace, user, prompt, request_id)
        if sid is None:
            return dict(site_id=site.site_id, state="budget", sid="", model="", screen="", events=[], cards=[])
        action = "poll"
    if action not in ("poll", "stop", "screen", "decide"):
        api.deny()
    run = _owner(sid, lock=action != "poll")
    if run.employee != user or run.workspace != workspace or (password and action != "decide"):
        api.deny()
    with DaemonClient.for_site() as client:
        try:
            doc, allowed, targets = _live(run)
        except frappe.PermissionError:
            client.abort(sid)
            raise
        if action == "stop":
            if client.get_session(sid)["state"] == "paused":
                client.cancel_pending(sid)
            else:
                client.abort(sid)
            frappe.cache.delete_value(_slot(sid))
        if action == "screen":
            waiting = frappe.cache.get_value(_slot(sid), use_local_cache=False) or {}
            check_challenge(challenge, waiting.get("nonce"))
            if (
                "read_screen" not in allowed
                or (decision == "approve" and not screen.strip())
                or len(screen) > 6000
                or decision not in ("approve", "deny")
            ):
                api.deny()
            result = native.screen_result(
                sid,
                waiting["token"],
                screen={"text": screen} if decision == "approve" else None,
                error="The employee declined to share this view." if decision == "deny" else None,
            )
            frappe.cache.delete_value(_slot(sid))
            if not result.get("delivered"):
                api.deny()
        events = client.entries(sid)["entries"]
        state = client.get_session(sid)["state"]
        calls = pending(events)
        if action == "decide":
            if not calls or decision not in ("approve", "deny"):
                api.deny()
            seq, call = next(((i, c) for i, c in calls if _challenge(sid, i, c) == challenge), (None, None))
            if not call or call["name"] not in allowed:
                api.deny()
            key = f"muster:answered:{sid}:{seq}:"
            call_id = call["id"]
            if frappe.cache.get_value(key + call_id, use_local_cache=False):
                api.deny()
            if decision == "approve" and call["name"] == "request_secret":
                _destination(call["args"], targets)
                if not password or len(password) > 4096:
                    api.deny()
                native.save_secret(sid, call_id, password)
                frappe.db.commit()
            elif password:
                api.deny()
            frappe.cache.set_value(
                key + call_id, "Approve" if decision == "approve" else "Deny", expires_in_sec=600
            )
            answers = {
                c["id"]: frappe.cache.get_value(key + c["id"], use_local_cache=False)
                for i, c in calls
                if i == seq
            }
            if all(answers.values()):
                try:
                    native.resume(sid, answers, seq)
                    frappe.db.commit()
                except Exception:
                    # An interrupted resume must not strand a fully answered batch.
                    # Poll the daemon before offering another decision on the same call.
                    for ident in answers:
                        frappe.cache.delete_value(key + ident)
                    raise
                return interact(workspace, "poll", sid)
        waiting = frappe.cache.get_value(_slot(sid), use_local_cache=False)
        if waiting and not client.tool_waiting(sid, waiting["token"]).get("waiting"):
            frappe.cache.delete_value(_slot(sid))
            waiting = None
        cards = (
            [_card(sid, i, c, targets) for i, c in calls if c.get("name") in allowed]
            if state in ("paused", "running")
            else []
        )
        return dict(
            site_id=site.site_id,
            sid=sid,
            model=doc.model,
            state=state,
            screen=waiting["nonce"] if waiting else "",
            cards=cards,
            events=history(events),
        )
