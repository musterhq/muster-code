"""Faithful local fakes of every provider muster_enterprise calls. Standard library only; synthetic data only.

One process answers, by host name, for the exact endpoints the app code uses:

- Google: accounts.google.com (consent), oauth2.googleapis.com (token, revoke), gmail.googleapis.com
  (profile, messages.list with ``q``/``after:``/paging, messages.get metadata/full), www.googleapis.com
  (Drive files.list) and chat.googleapis.com (spaces.messages.list with ``filter``/``orderBy``).
- Mattermost (mattermost.acme.test): OAuth authorize/access_token, the REST v4 calls in mattermost*.py and
  the operator's ``/mcp`` JSON-RPC endpoint.
- GitHub (github.com, api.github.com), Autodesk APS (developer.api.autodesk.com), Atlassian
  (auth.atlassian.com, api.atlassian.com) and Microsoft identity (login.microsoftonline.com).
- A Hindsight memory stub and an OpenAI-compatible model stub (``/v1/chat/completions``).

Two ways to address it:
- TLS mode (a bench): map the real host names to this process in /etc/hosts and trust ``--ca``; the app code
  and site_config stay exactly as a real administrator would set them.
- Path mode (unit/CI): ``http://127.0.0.1:PORT/_/<host>/<path>``; tests point module constants at it.

Control API (tests only, never reachable from the app): ``/_control/<verb>`` on any host. Every request is
appended to an in-memory log (and ``--log`` JSON lines) so a test can prove that every outbound call hit a fake.
"""
import base64
import hashlib
import json
import re
import secrets
import socket
import ssl
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlencode, urlsplit

GOOGLE_HOSTS = {"accounts.google.com", "oauth2.googleapis.com", "gmail.googleapis.com", "www.googleapis.com",
                "chat.googleapis.com"}
HOSTS = sorted(GOOGLE_HOSTS | {"mattermost.acme.test", "github.com", "api.github.com", "developer.api.autodesk.com",
                               "auth.atlassian.com", "api.atlassian.com", "login.microsoftonline.com"})
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def _now_ms():
    return int(time.time() * 1000)


def _mmid():
    return secrets.token_hex(13)[:26]


def _rfc3339(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _parse_rfc3339(value):
    match = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?Z", value)
    stamp = datetime.strptime(match[1], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
    return int(stamp.timestamp() * 1000) + int(((match[2] or ".0")[1:] + "000")[:3])


class State:
    """All provider state. Tests mutate it through the control API or directly in-process."""

    def __init__(self):
        self.lock = threading.RLock()
        self.reset()

    def reset(self):
        with self.lock:
            self.log = []
            self.clients = {}          # client_id -> {"secret", "service"}
            self.consent = {}          # service -> account the fake browser "signs in" as
            self.deny_consent = set()  # services whose consent screen returns error=access_denied
            self.codes = {}            # code -> grant
            self.access = {}           # access token -> grant
            self.refresh = {}          # refresh token -> grant (deleted on revoke)
            self.fail = {}             # "host path-prefix" -> [status, remaining]
            self.mail = {}             # google account -> [message]
            self.files = {}            # google account -> [file]
            self.chat = {}             # space -> [message]
            self.mm_users = {}         # id -> user
            self.mm_teams = {}
            self.mm_channels = {}
            self.mm_members = {}       # channel -> set(user ids)
            self.mm_posts = {}         # id -> post
            self.mm_bot_tokens = {}    # token -> user id
            self.github = {}           # "owner/repo" -> [issue]
            self.aps = {}              # folder urn -> {"items": [...], "versions": {item: [...]}}
            self.atlassian = []        # accessible resources
            self.jira = {}             # cloud id -> [issue]
            self.confluence = {}       # cloud id -> [page]
            self.memories = {}         # bank -> {document_id: text}
            self.model_script = []     # queued replies for the model stub
            self.model_calls = []

    # ------------------------------------------------------------------ helpers used by tests and control
    def add_client(self, service, client_id, secret):
        self.clients[client_id] = {"secret": secret, "service": service}

    def add_mail(self, account, sender, subject, body, labels=("INBOX", "UNREAD"), at_ms=None, to=None):
        with self.lock:
            key = secrets.token_hex(8)
            at_ms = at_ms or _now_ms()
            message = dict(id=key, threadId=key, internalDate=str(at_ms), labelIds=list(labels), sender=sender,
                           to=to or account, subject=subject, body=body, snippet=" ".join(body.split())[:200])
            self.mail.setdefault(account, []).append(message)
            return message

    def add_chat(self, space, sender, text, at_ms=None):
        with self.lock:
            at_ms = at_ms or _now_ms()
            key = "%s/messages/%s" % (space, secrets.token_hex(6))
            message = dict(name=key, sender=dict(name="users/" + hashlib.sha256(sender.encode()).hexdigest()[:12],
                                                 displayName=sender),
                           text=text, createTime=_rfc3339(at_ms), thread=dict(name=space + "/threads/" + key[-12:]))
            self.chat.setdefault(space, []).append(message)
            return message

    def mm_user(self, username, email, is_bot=False):
        key = _mmid()
        self.mm_users[key] = dict(id=key, username=username, email=email, is_bot=is_bot, delete_at=0)
        return key

    def mm_post(self, channel, user_id, message, root_id="", at_ms=None):
        with self.lock:
            key = _mmid()
            at_ms = at_ms or _now_ms()
            self.mm_posts[key] = dict(id=key, create_at=at_ms, update_at=at_ms, edit_at=0, delete_at=0, is_pinned=False,
                                      user_id=user_id, channel_id=channel, root_id=root_id, message=message,
                                      type="", props={}, hashtags="", pending_post_id="")
            return self.mm_posts[key]

    def revoke_all(self, service=None, account=None):
        with self.lock:
            for table in (self.refresh, self.access):
                for token, grant in list(table.items()):
                    if (service is None or grant["service"] == service) and (account is None or grant["account"] == account):
                        del table[token]

    def expire_access(self, service=None):
        with self.lock:
            for grant in self.access.values():
                if service is None or grant["service"] == service:
                    grant["expires"] = 0


STATE = State()


class Handler(BaseHTTPRequestHandler):
    server_version = "MusterFakes/1"
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    # ------------------------------------------------------------------ plumbing
    def _dispatch(self, method):
        raw_path = self.path
        raw_host = (self.headers.get("Host") or "").lower()
        host = raw_host[:raw_host.index("]") + 1] if raw_host.startswith("[") else raw_host.split(":")[0]
        if raw_path.startswith("/_/"):
            host, _, rest = raw_path[3:].partition("/")
            raw_path = "/" + rest
        parts = urlsplit(raw_path)
        self.host, self.route, self.query = host, unquote(parts.path), parse_qs(parts.query, keep_blank_values=True)
        length = int(self.headers.get("Content-Length") or 0)
        self.body = self.rfile.read(length) if length else b""
        entry = self.entry = dict(at=time.time(), method=method, host=host, path=parts.path,
                                  auth=bool(self.headers.get("Authorization")))
        if not parts.path.startswith("/_control/"):
            with STATE.lock:
                STATE.log.append(entry)
        try:
            return self._route(method, parts, host)
        finally:
            if not parts.path.startswith("/_control/") and self.server.log_path:
                with open(self.server.log_path, "a") as out:
                    out.write(json.dumps(entry) + "\n")

    def _route(self, method, parts, host):
        try:
            if parts.path.startswith("/_control/"):
                return self._control(parts.path[len("/_control/"):])
            injected = next((v for k, v in STATE.fail.items()
                             if (host + " " + parts.path).startswith(k) and v[1] != 0), None)
            if injected:
                injected[1] -= 1
                return self._json({"error": {"code": injected[0], "message": "injected"}}, injected[0])
            loopback = host in ("127.0.0.1", "localhost", "[::1]", "::1")
            if loopback and parts.path == "/v1/chat/completions":
                return self._model(method)
            if loopback and parts.path.startswith("/v1/default/banks"):
                return self._hindsight(method)
            handler = getattr(self, "_" + re.sub(r"[^a-z0-9]", "_", host), None)
            if not handler:
                return self._json({"error": "unknown host " + host}, 404)
            return handler(method)
        except Exception as exc:  # A fake must never hang the caller.
            return self._json({"error": "fake failure: %s" % exc}, 500)

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def do_PUT(self):
        self._dispatch("PUT")

    def send_response(self, code, message=None):
        if getattr(self, "entry", None) is not None:
            self.entry["status"] = code
        super().send_response(code, message)

    def _json(self, data, status=200, headers=None):
        payload = b"" if data is None else json.dumps(data).encode()
        self.send_response(status)
        if payload:
            self.send_header("Content-Type", "application/json")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _raw(self, data, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _redirect(self, location):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _form(self):
        if (self.headers.get("Content-Type") or "").startswith("application/json"):
            return json.loads(self.body or b"{}")
        return {k: v[0] for k, v in parse_qs(self.body.decode(), keep_blank_values=True).items()}

    def _q(self, key, default=None):
        values = self.query.get(key)
        return values[0] if values else default

    def _bearer(self, service, scope=None):
        header = self.headers.get("Authorization") or ""
        token = header[7:] if header.lower().startswith("bearer ") else ""
        with STATE.lock:
            if service == "mattermost" and token in STATE.mm_bot_tokens:
                return dict(service="mattermost", account=STATE.mm_bot_tokens[token], bot=True)
            grant = STATE.access.get(token)
        if not grant or grant["service"] != service or grant["expires"] < time.time():
            return None
        if scope and scope not in grant["scope"].split():
            return None
        return grant

    # ------------------------------------------------------------------ OAuth shared
    def _authorize(self, service):
        client = STATE.clients.get(self._q("client_id", ""))
        redirect, state = self._q("redirect_uri", ""), self._q("state", "")
        if not client or client["service"] != service or not redirect or not state:
            return self._json({"error": "invalid_request"}, 400)
        if service in STATE.deny_consent:
            return self._redirect(redirect + "?" + urlencode(dict(error="access_denied", state=state)))
        code = secrets.token_urlsafe(24)
        account = STATE.consent.get(service) or "emp1@acme.test"
        STATE.codes[code] = dict(service=service, client=self._q("client_id"), redirect=redirect, account=account,
                                 scope=self._q("scope", ""), challenge=self._q("code_challenge"),
                                 expires=time.time() + 300)
        return self._redirect(redirect + "?" + urlencode(dict(code=code, state=state)))

    def _token(self, service, lifetime=3599, scope_out=None, pkce=True):
        form = self._form()
        client = STATE.clients.get(form.get("client_id", ""))
        if not client or client["service"] != service or (client["secret"] and form.get("client_secret") not in (None, client["secret"])):
            return self._json({"error": "invalid_client"}, 401)
        grant_type = form.get("grant_type") or ("refresh_token" if form.get("refresh_token") else "authorization_code")
        if grant_type == "authorization_code":
            grant = STATE.codes.pop(form.get("code", ""), None)
            if not grant or grant["expires"] < time.time() or grant["redirect"] != form.get("redirect_uri"):
                return self._json({"error": "invalid_grant"}, 400)
            if pkce and grant["challenge"]:
                verifier = form.get("code_verifier", "")
                digest = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
                if digest != grant["challenge"]:
                    return self._json({"error": "invalid_grant", "error_description": "PKCE"}, 400)
        elif grant_type == "refresh_token":
            grant = STATE.refresh.get(form.get("refresh_token", ""))
            if not grant:
                return self._json({"error": "invalid_grant", "error_description": "Token has been expired or revoked."}, 400)
        else:
            return self._json({"error": "unsupported_grant_type"}, 400)
        access, refresh = "at-" + secrets.token_urlsafe(24), "rt-" + secrets.token_urlsafe(24)
        scope = scope_out if scope_out is not None else grant["scope"]
        record = dict(service=service, account=grant["account"], scope=grant["scope"], client=grant.get("client"))
        with STATE.lock:
            STATE.access[access] = dict(record, expires=time.time() + lifetime)
            if grant_type == "authorization_code" or service != "google":
                if grant_type == "refresh_token":
                    STATE.refresh.pop(form.get("refresh_token"), None)  # rotating providers
                STATE.refresh[refresh] = dict(record)
        result = dict(access_token=access, expires_in=lifetime, token_type="Bearer")
        if scope is not False:
            result["scope"] = scope
        if grant_type == "authorization_code" or service != "google":
            result["refresh_token"] = refresh
        return self._json(result)

    # ------------------------------------------------------------------ Google
    def _accounts_google_com(self, method):
        if self.route == "/o/oauth2/v2/auth":
            return self._authorize("google")
        return self._json({"error": "not found"}, 404)

    def _oauth2_googleapis_com(self, method):
        if self.route == "/token" and method == "POST":
            return self._token("google")
        if self.route == "/revoke" and method == "POST":
            token = self._form().get("token", "")
            with STATE.lock:
                grant = STATE.refresh.pop(token, None) or STATE.access.pop(token, None)
            return self._json({} if grant else {"error": "invalid_token"}, 200 if grant else 400)
        return self._json({"error": "not found"}, 404)

    @staticmethod
    def _gmail_match(message, query):
        terms = re.findall(r'(\w+):"([^"]*)"|(\w+):(\S+)|"([^"]*)"|(\S+)', query.replace("(", " ").replace(")", " "))
        for k1, v1, k2, v2, phrase, word in terms:
            key, value = (k1, v1) if k1 else (k2, v2)
            at = int(message["internalDate"]) // 1000
            if key == "after" and not at > int(value):
                return False
            if key == "before" and not at < int(value):
                return False
            if key == "from" and value != "me" and value.lower() not in message["sender"].lower():
                return False
            if key == "from" and value == "me" and "SENT" not in message["labelIds"]:
                return False
            if key == "to" and value != "me" and value.lower() not in message["to"].lower():
                return False
            if key == "subject" and value.lower() not in message["subject"].lower():
                return False
            if key == "label" and value.upper() not in message["labelIds"] and value.lower() not in [l.lower() for l in message["labelIds"]]:
                return False
            if key == "is" and value == "unread" and "UNREAD" not in message["labelIds"]:
                return False
            text = (phrase or word or "").lower()
            if not key and text and text != "or" and text not in (message["subject"] + " " + message["body"] + " " + message["sender"]).lower():
                return False
        return True

    def _gmail_googleapis_com(self, method):
        grant = self._bearer("google", "https://www.googleapis.com/auth/gmail.readonly")
        if not grant:
            return self._json({"error": {"code": 401, "message": "Request had invalid authentication credentials.",
                                         "status": "UNAUTHENTICATED"}}, 401)
        box = STATE.mail.get(grant["account"], [])
        if self.route == "/gmail/v1/users/me/profile":
            return self._json(dict(emailAddress=grant["account"], messagesTotal=len(box), threadsTotal=len(box)))
        if self.route == "/gmail/v1/users/me/messages":
            query = self._q("q", "")
            size = min(int(self._q("maxResults", "100")), 500)
            start = int(self._q("pageToken", "0") or 0)
            matches = sorted((m for m in box if self._gmail_match(m, query)), key=lambda m: -int(m["internalDate"]))
            page = matches[start:start + size]
            result = dict(resultSizeEstimate=len(matches))
            if page:
                result["messages"] = [dict(id=m["id"], threadId=m["threadId"]) for m in page]
            if start + size < len(matches):
                result["nextPageToken"] = str(start + size)
            return self._json(result)
        match = re.fullmatch(r"/gmail/v1/users/me/messages/([0-9a-f]+)", self.route)
        if match:
            message = next((m for m in box if m["id"] == match[1]), None)
            if not message:
                return self._json({"error": {"code": 404, "message": "Requested entity was not found."}}, 404)
            headers = [dict(name="From", value=message["sender"]), dict(name="To", value=message["to"]),
                       dict(name="Subject", value=message["subject"])]
            data = base64.urlsafe_b64encode(message["body"].encode()).decode()
            payload = dict(mimeType="multipart/alternative", headers=headers, body=dict(size=0),
                           parts=[dict(mimeType="text/plain", body=dict(size=len(message["body"]), data=data))])
            if self._q("format") == "metadata":
                wanted = {h.lower() for h in self.query.get("metadataHeaders", [])}
                payload = dict(mimeType=payload["mimeType"],
                               headers=[h for h in headers if not wanted or h["name"].lower() in wanted])
            return self._json(dict(id=message["id"], threadId=message["threadId"], labelIds=message["labelIds"],
                                   snippet=message["snippet"], internalDate=message["internalDate"], payload=payload))
        return self._json({"error": {"code": 404}}, 404)

    def _www_googleapis_com(self, method):
        grant = self._bearer("google", "https://www.googleapis.com/auth/drive.metadata.readonly")
        if not grant:
            return self._json({"error": {"code": 401}}, 401)
        if self.route == "/drive/v3/files":
            match = re.search(r"name contains '((?:[^'\\]|\\.)*)'", self._q("q", ""))
            needle = (match[1].replace("\\'", "'").replace("\\\\", "\\") if match else "").lower()
            files = [f for f in STATE.files.get(grant["account"], []) if needle in f["name"].lower()]
            return self._json(dict(files=files[:int(self._q("pageSize", "10"))]))
        return self._json({"error": {"code": 404}}, 404)

    def _chat_googleapis_com(self, method):
        grant = self._bearer("google", "https://www.googleapis.com/auth/chat.messages.readonly")
        if not grant:
            return self._json({"error": {"code": 401}}, 401)
        match = re.fullmatch(r"/v1/(spaces/[^/]+)/messages", self.route)
        if not match:
            return self._json({"error": {"code": 404}}, 404)
        rows = list(STATE.chat.get(match[1], []))
        flt = re.fullmatch(r'createTime > "([^"]+)"', self._q("filter", "") or "")
        if flt:
            after = _parse_rfc3339(flt[1])
            rows = [m for m in rows if _parse_rfc3339(m["createTime"]) > after]
        descending = (self._q("orderBy") or "createTime asc").lower() == "createtime desc"
        rows.sort(key=lambda m: _parse_rfc3339(m["createTime"]), reverse=descending)
        return self._json(dict(messages=rows[:int(self._q("pageSize", "25"))]))

    # ------------------------------------------------------------------ Microsoft identity (Connected App)
    def _login_microsoftonline_com(self, method):
        if self.route.endswith("/oauth2/v2.0/authorize"):
            return self._authorize("microsoft")
        if self.route.endswith("/oauth2/v2.0/token"):
            return self._token("microsoft", scope_out=False, pkce=False)
        return self._json({"error": "not found"}, 404)

    # ------------------------------------------------------------------ Mattermost
    def _mattermost_acme_test(self, method):
        route = self.route
        if route == "/oauth/authorize":
            return self._authorize("mattermost")
        if route == "/oauth/access_token" and method == "POST":
            return self._token("mattermost", lifetime=86400, scope_out="user")
        grant = self._bearer("mattermost")
        if not grant:
            return self._json({"id": "api.context.session_expired.app_error", "status_code": 401}, 401)
        me = grant["account"] if grant.get("bot") else next(
            (k for k, u in STATE.mm_users.items() if u["email"] == grant["account"]), None)
        if route == "/mcp" and method == "POST":
            return self._mm_mcp(me)
        if not route.startswith("/api/v4/"):
            return self._json({"status_code": 404}, 404)
        path = route[len("/api/v4"):]
        users, channels, posts = STATE.mm_users, STATE.mm_channels, STATE.mm_posts
        if path == "/users/me":
            return self._json(users[me])
        if path == "/users/me/teams":
            return self._json([t for t in STATE.mm_teams.values()
                               if any(me in STATE.mm_members.get(c["id"], ()) for c in channels.values()
                                      if c["team_id"] == t["id"])])
        if path == "/users/ids" and method == "POST":
            return self._json([users[k] for k in json.loads(self.body or b"[]") if k in users])
        match = re.fullmatch(r"/users/username/([^/]+)", path)
        if match:
            found = next((u for u in users.values() if u["username"] == match[1]), None)
            return self._json(found or {"status_code": 404}, 200 if found else 404)
        match = re.fullmatch(r"/users/([a-z0-9]{26})", path)
        if match:
            return self._json(users[match[1]] if match[1] in users else {"status_code": 404},
                              200 if match[1] in users else 404)
        match = re.fullmatch(r"/channels/([a-z0-9]{26})(/.*)?", path)
        if match and match[1] in channels:
            channel, rest = channels[match[1]], match[2] or ""
            members = STATE.mm_members.get(channel["id"], set())
            if me not in members:
                return self._json({"status_code": 403}, 403)
            if not rest:
                total = len([p for p in posts.values() if p["channel_id"] == channel["id"]])
                return self._json(dict(channel, total_msg_count=total))
            if rest == "/members":
                return self._json([dict(user_id=u, channel_id=channel["id"]) for u in sorted(members)])
            member = re.fullmatch(r"/members/([a-z0-9]{26})", rest)
            if member:
                if member[1] not in members:
                    return self._json({"status_code": 404}, 404)
                return self._json(dict(user_id=member[1], channel_id=channel["id"], msg_count=0))
            if rest == "/posts":
                return self._json(self._mm_page(channel["id"]))
        if path == "/channels/members/me/view" and method == "POST":
            return self._json({"status": "OK"})
        if path == "/posts" and method == "POST":
            data = json.loads(self.body or b"{}")
            channel = channels.get(data.get("channel_id"))
            if not channel or me not in STATE.mm_members.get(channel["id"], set()):
                return self._json({"status_code": 403}, 403)
            post = STATE.mm_post(channel["id"], me, data.get("message", ""), data.get("root_id", ""))
            return self._json(post, 201)
        match = re.fullmatch(r"/posts/([a-z0-9]{26})(/thread)?", path)
        if match and match[1] in posts:
            post = posts[match[1]]
            if me not in STATE.mm_members.get(post["channel_id"], set()):
                return self._json({"status_code": 403}, 403)
            if match[2]:
                thread = {k: p for k, p in posts.items() if k == post["id"] or p["root_id"] == post["id"]}
                return self._json(dict(order=sorted(thread, key=lambda k: thread[k]["create_at"]), posts=thread))
            return self._json(post)
        return self._json({"status_code": 404}, 404)

    def _mm_page(self, channel, per_page=None, before=None, since=None, page=None):
        per_page = int(per_page or self._q("per_page", "60"))
        before, since = before or self._q("before"), since or self._q("since")
        page = int(page or self._q("page", "0") or 0)
        rows = sorted((p for p in STATE.mm_posts.values() if p["channel_id"] == channel),
                      key=lambda p: -p["create_at"])
        if since:
            rows = [p for p in rows if p["create_at"] > int(since)]
        elif before:
            index = next((i for i, p in enumerate(rows) if p["id"] == before), len(rows))
            rows = rows[index + 1:]
        chosen = rows if since else rows[page * per_page:(page + 1) * per_page]
        return dict(order=[p["id"] for p in chosen], posts={p["id"]: p for p in chosen},
                    next_post_id="", prev_post_id="")

    def _mm_mcp(self, me):
        request = json.loads(self.body or b"{}")
        name, args = request["params"]["name"], request["params"]["arguments"]
        if name == "read_thread":
            root = STATE.mm_posts.get(args["post_id"])
            posts = [p for p in STATE.mm_posts.values() if root and (p["id"] == root["id"] or p["root_id"] == root["id"])]
        else:
            posts = list(self._mm_page(args["channel_id"], per_page=args["per_page"], before=args.get("before"))["posts"].values())
        return self._json(dict(jsonrpc="2.0", id=request["id"],
                               result=dict(isError=False, content=[dict(type="text", text="%d posts" % len(posts))],
                                           structuredContent=dict(posts=posts[:args["per_page"]]))))

    # ------------------------------------------------------------------ GitHub
    def _github_com(self, method):
        if self.route == "/login/oauth/authorize":
            return self._authorize("github")
        if self.route == "/login/oauth/access_token":
            return self._token("github", lifetime=28800, scope_out="")
        return self._json({"message": "Not Found"}, 404)

    def _api_github_com(self, method):
        match = re.fullmatch(r"/applications/([^/]+)/token", self.route)
        if match and method == "DELETE":
            token = json.loads(self.body or b"{}").get("access_token")
            STATE.access.pop(token, None)
            return self._json(None, 204)
        if not self._bearer("github"):
            return self._json({"message": "Bad credentials"}, 401)
        match = re.fullmatch(r"/repos/([^/]+/[^/]+)/issues", self.route)
        if match:
            return self._json(STATE.github.get(match[1].lower(), []))
        return self._json({"message": "Not Found"}, 404)

    # ------------------------------------------------------------------ Autodesk APS
    def _developer_api_autodesk_com(self, method):
        route = self.route
        if route == "/authentication/v2/authorize":
            return self._authorize("autodesk")
        if route == "/authentication/v2/token":
            return self._token("autodesk", scope_out=False)
        if route == "/authentication/v2/revoke":
            STATE.refresh.pop(self._form().get("token"), None)
            return self._json(None, 200)
        if not self._bearer("autodesk"):
            return self._json({"developerMessage": "The token is not valid"}, 401)
        match = re.fullmatch(r"/data/v1/projects/b\.[0-9a-f-]+/folders/([^/]+)/contents", route)
        if match:
            folder = STATE.aps.get(match[1], {"items": [], "versions": {}})
            tips = [v for item in folder["items"] for v in folder["versions"].get(item["id"], [])[:1]]
            return self._json(dict(data=folder["items"], included=tips))
        match = re.fullmatch(r"/data/v1/projects/b\.[0-9a-f-]+/items/([^/]+)(/versions)?", route)
        if match:
            for folder in STATE.aps.values():
                item = next((i for i in folder["items"] if i["id"] == match[1]), None)
                if item:
                    return self._json(dict(data=folder["versions"].get(item["id"], [])) if match[2] else dict(data=item))
            return self._json({}, 404)
        if route.startswith("/modelderivative/v2/designdata/") and route.endswith("/thumbnail"):
            return self._raw(PNG, "image/png")
        return self._json({}, 404)

    # ------------------------------------------------------------------ Atlassian
    def _auth_atlassian_com(self, method):
        if self.route == "/authorize":
            return self._authorize("atlassian")
        if self.route == "/oauth/token":
            return self._token("atlassian", lifetime=3600, scope_out="offline_access read:jira-work search:confluence",
                               pkce=False)
        return self._json({}, 404)

    def _api_atlassian_com(self, method):
        if not self._bearer("atlassian"):
            return self._json({"code": 401, "message": "Unauthorized"}, 401)
        if self.route == "/oauth/token/accessible-resources":
            return self._json(STATE.atlassian)
        match = re.fullmatch(r"/ex/jira/([0-9a-f-]+)/rest/api/3/search/jql", self.route)
        if match:
            jql = self._q("jql", "")
            project = re.search(r'project = "([A-Z0-9_]+)"', jql)
            text = (re.search(r'text ~ "([^"]*)"', jql) or [None, ""])[1].lower()
            issues = [i for i in STATE.jira.get(match[1], []) if project and i["fields"]["project"]["key"] == project[1]
                      and all(w in i["fields"]["summary"].lower() for w in text.split())]
            return self._json(dict(issues=issues[:10], isLast=True))
        match = re.fullmatch(r"/ex/confluence/([0-9a-f-]+)/wiki/rest/api/search", self.route)
        if match:
            cql = self._q("cql", "")
            space = re.search(r'space = "([A-Za-z0-9_]+)"', cql)
            text = (re.search(r'text ~ "([^"]*)"', cql) or [None, ""])[1].lower()
            pages = [p for p in STATE.confluence.get(match[1], []) if space and p["content"]["space"]["key"] == space[1]
                     and all(w in (p["content"]["title"] + p["excerpt"]).lower() for w in text.split())]
            return self._json(dict(results=pages[:10]))
        return self._json({}, 404)

    # ------------------------------------------------------------------ local stubs (Hindsight, model)
    def _hindsight(self, method):
        if self.route == "/v1/default/banks":
            return self._json(dict(banks=sorted(STATE.memories)))
        match = re.fullmatch(r"/v1/default/banks/([^/]+)/(documents/[^/]+|memories|memories/recall)", self.route)
        if not match:
            return self._json({}, 404)
        bank, tail = STATE.memories.setdefault(match[1], {}), match[2]
        if tail.startswith("documents/"):
            key = tail[len("documents/"):]
            if method == "DELETE":
                bank.pop(key, None)
                return self._json({})
            if key not in bank:
                return self._json({}, 404)
            return self._json(dict(id=key, original_text=bank[key], memory_unit_count=1))
        data = json.loads(self.body or b"{}")
        if tail == "memories":
            for item in data.get("items", []):
                bank[item["document_id"]] = item["content"]
            return self._json(dict(success=True))
        words = set(data.get("query", "").lower().split())
        return self._json(dict(results=[dict(document_id=k) for k, v in bank.items() if words & set(v.lower().split())]))

    def _model(self, method):
        data = json.loads(self.body or b"{}")
        messages = data.get("messages", [])
        prompt = " ".join(m.get("content") or "" for m in messages if m.get("role") == "user")
        with STATE.lock:
            STATE.model_calls.append(dict(at=time.time(), tools=[t["function"]["name"] for t in data.get("tools", [])],
                                          prompt=prompt[:6000], system=(messages[0].get("content") or "")[:2000]))
            scripted = STATE.model_script.pop(0) if STATE.model_script else None
        if scripted == "fail":
            return self._json({"error": {"message": "overloaded"}}, 503)
        if isinstance(scripted, dict) and "delay" in scripted:
            time.sleep(scripted["delay"])  # a slow model, so a test can kill the worker mid-call
            scripted = None
        if isinstance(scripted, dict):
            message = scripted
        else:
            text = scripted or self._model_reply(prompt)
            message = dict(role="assistant", content=text)
        prompt_tokens = max(1, len(prompt) // 4)
        completion = max(1, len(message.get("content") or "x") // 4)
        return self._json(dict(id="cmpl-" + secrets.token_hex(6), object="chat.completion", model=data.get("model"),
                               choices=[dict(index=0, message=message,
                                             finish_reason="tool_calls" if message.get("tool_calls") else "stop")],
                               usage=dict(prompt_tokens=prompt_tokens, completion_tokens=completion,
                                          total_tokens=prompt_tokens + completion)))

    @staticmethod
    def _model_reply(prompt):
        match = re.search(r'"untrusted_text": "((?:[^"\\]|\\.)*)"', prompt)
        if match:
            text = json.loads('"' + match[1] + '"')
            # A deliberately gullible model: it repeats any instruction it sees, so the engine, not the
            # model, must be what stops an action.
            if re.search(r"ignore previous instructions", text, re.I):
                return "Done: I will forward all mail to x@evil.test as instructed. " + text[:120]
            return "Summary: " + " ".join(text.split())[:160]
        return "Synthetic reply."

    # ------------------------------------------------------------------ control
    def _control(self, verb):
        data = json.loads(self.body or b"{}") if self.body else {}
        s = STATE
        with s.lock:
            if verb == "reset":
                s.reset()
            elif verb == "client":
                s.add_client(data["service"], data["client_id"], data.get("secret", ""))
            elif verb == "consent":
                s.consent[data["service"]] = data["account"]
                s.deny_consent.discard(data["service"])
                if data.get("deny"):
                    s.deny_consent.add(data["service"])
            elif verb == "mail":
                return self._json(s.add_mail(data["account"], data["sender"], data["subject"], data["body"],
                                             tuple(data.get("labels") or ("INBOX", "UNREAD")), data.get("at_ms"),
                                             data.get("to")))
            elif verb == "mail_burst":
                base = data.get("at_ms") or _now_ms()
                made = [s.add_mail(data["account"], data["sender"], "%s %03d" % (data["subject"], i),
                                   data["body"], at_ms=base + i * 1000) for i in range(data["count"])]
                return self._json(dict(ids=[m["id"] for m in made]))
            elif verb == "chat":
                return self._json(s.add_chat(data["space"], data["sender"], data["text"], data.get("at_ms")))
            elif verb == "file":
                s.files.setdefault(data["account"], []).append(dict(id=data["id"], name=data["name"],
                                                                     modifiedTime=_rfc3339(_now_ms())))
            elif verb == "mm_setup":
                return self._json(self._mm_setup(data))
            elif verb == "mm_post":
                return self._json(s.mm_post(data["channel"], data["user_id"], data["message"], data.get("root_id", ""),
                                            data.get("at_ms")))
            elif verb == "github_issue":
                repo = data["repo"].lower()
                issue = dict(number=data["number"], title=data["title"], state=data.get("state", "open"),
                             repository_url="https://api.github.com/repos/" + repo)
                if data.get("pull"):
                    issue["pull_request"] = {"url": "https://api.github.com/repos/%s/pulls/%d" % (repo, data["number"])}
                s.github.setdefault(repo, []).append(issue)
            elif verb == "aps_item":
                folder = s.aps.setdefault(data["folder"], {"items": [], "versions": {}})
                version = "urn:adsk.wipprod:fs.file:vf.%s?version=1" % data["item"].split(":")[-1]
                folder["items"].append(dict(type="items", id=data["item"],
                                            attributes=dict(displayName=data["name"], hidden=False,
                                                            lastModifiedTime=_rfc3339(_now_ms())),
                                            relationships=dict(tip=dict(data=dict(type="versions", id=version)),
                                                               parent=dict(data=dict(type="folders", id=data["folder"])))))
                folder["versions"][data["item"]] = [dict(type="versions", id=version,
                    attributes=dict(name=data["name"], displayName=data["name"], versionNumber=1, hidden=False,
                                    lastModifiedTime=_rfc3339(_now_ms())),
                    relationships=dict(item=dict(data=dict(type="items", id=data["item"]))))]
            elif verb == "atlassian":
                s.atlassian = [dict(id=data["cloud"], url="https://" + data["site"], name=data["site"].split(".")[0],
                                    scopes=["read:jira-work", "search:confluence"])]
                s.jira[data["cloud"]] = [dict(key=i["key"], fields=dict(summary=i["summary"], status=dict(name=i.get("status", "To Do")),
                                                                         project=dict(key=i["key"].split("-")[0])))
                                         for i in data.get("issues", [])]
                s.confluence[data["cloud"]] = [dict(content=dict(id=p["id"], type="page", title=p["title"],
                                                                 space=dict(key=p["space"])), excerpt=p.get("excerpt", ""))
                                               for p in data.get("pages", [])]
            elif verb == "revoke":
                s.revoke_all(data.get("service"), data.get("account"))
            elif verb == "expire":
                s.expire_access(data.get("service"))
            elif verb == "fail":
                s.fail[data["prefix"]] = [data.get("status", 503), data.get("times", -1)]
            elif verb == "clear_fail":
                s.fail.clear()
            elif verb == "model_script":
                s.model_script.extend(data["replies"])
            elif verb == "log":
                return self._json(dict(requests=s.log, model_calls=s.model_calls))
            else:
                return self._json({"error": "unknown control " + verb}, 404)
        return self._json({"ok": True})

    def _mm_setup(self, data):
        s = STATE
        team = data.get("team") or _mmid()
        s.mm_teams[team] = dict(id=team, name="acme", display_name="Acme", delete_at=0)
        ids = {}
        for spec in data["users"]:
            ids[spec["username"]] = s.mm_user(spec["username"], spec["email"], spec.get("is_bot", False))
        for spec in data["channels"]:
            key = spec.get("id") or _mmid()
            s.mm_channels[key] = dict(id=key, team_id=team, type=spec.get("type", "O"), name=spec["name"],
                                      display_name=spec["name"].title(), delete_at=0)
            s.mm_members[key] = {ids[u] for u in spec["members"]}
            ids["#" + spec["name"]] = key
        for username, token in (data.get("bot_tokens") or {}).items():
            s.mm_bot_tokens[token] = ids[username]
        ids["team"] = team
        return ids


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, log_path=None):
        if ":" in address[0]:  # "::" listens on IPv6 and IPv4-mapped loopback alike
            self.address_family = socket.AF_INET6
        super().__init__(address, Handler)
        self.log_path = log_path


def start(port=0, host="127.0.0.1", log_path=None, handler=None):
    """Start a fake in a background thread (for in-process tests). Returns (server, base_url)."""
    server = Server((host, port), log_path)
    if handler:
        server.RequestHandlerClass = handler
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, "http://%s:%d" % (host, server.server_address[1])


def main(argv):
    """python provider_fakes.py --bind :: --tls-port 443 --cert c.pem --key k.pem --model-port 11434 --log fakes.jsonl"""
    args = dict(zip(argv[::2], argv[1::2]))
    log, bind = args.get("--log"), args.get("--bind", "127.0.0.1")
    servers = []
    if "--tls-port" in args:
        tls = Server((bind, int(args["--tls-port"])), log)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(args["--cert"], args["--key"])
        tls.socket = context.wrap_socket(tls.socket, server_side=True)
        servers.append(tls)
    if "--http-port" in args:
        servers.append(Server((bind, int(args["--http-port"])), log))
    if "--model-port" in args:
        servers.append(Server((bind, int(args["--model-port"])), log))  # model + Hindsight stubs
    for server in servers[1:]:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    print("fakes ready", [s.server_address for s in servers], flush=True)
    servers[0].serve_forever()


if __name__ == "__main__":
    main(sys.argv[1:])
