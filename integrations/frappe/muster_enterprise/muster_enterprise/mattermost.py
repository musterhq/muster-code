"""Server-pinned Mattermost OAuth and employee-only channel operations."""
import re
from urllib.parse import urlsplit

from muster_enterprise.config import get as setting
from muster_enterprise import providers
from muster_enterprise.google import _require

ID = re.compile("[a-z0-9]{26}")
NONCE = re.compile("[A-Za-z0-9_-]{16,64}")
PAGE = 30


def origin():
    url = setting("muster_mattermost_origin") or ""
    if url == "http://localhost:18065" and providers._local("mattermost") and setting("muster_mattermost_private_pilot") is True:
        return url
    if not re.fullmatch(r"https://[a-z0-9.-]+(?::[0-9]{1,5})?", url):
        return ""
    try:
        return url if urlsplit(url).port != 0 else ""
    except ValueError:
        return ""


def channels(site, row):
    approved = set((site.mattermost_channels or "").split())
    selected = set((row.mattermost_channels or "").split())
    if (not site.allow_mattermost or not row.allow_mattermost or not row.allow_inbox
            or not selected or len(selected) > 10 or not selected <= approved
            or not all(ID.fullmatch(item) for item in selected)):
        return []
    return sorted(selected)


def _mcp_read(host, headers, channel, root, before):
    """Use the operator's same-origin Mattermost MCP endpoint with this employee's grant."""
    import uuid
    _require(host == origin() and host.startswith("https://"))
    args = {"post_id":root,"per_page":100} if root else {"channel_id":channel,"per_page":PAGE}
    if before:
        args["before"] = before
    rid = str(uuid.uuid4())
    request = dict(jsonrpc="2.0",id=rid,method="tools/call",
                   params={"name":"read_thread" if root else "read_channel_posts","arguments":args})
    result = providers._call("POST",host + "/mcp",headers={**headers,
        "Accept":"application/json, text/event-stream","MCP-Protocol-Version":"2025-06-18"},json=request)
    _require(isinstance(result,dict) and result.get("jsonrpc")=="2.0" and result.get("id")==rid
             and "error" not in result and isinstance(result.get("result"),dict))
    reply = result["result"]
    data = reply.get("structuredContent")
    _require(reply.get("isError") is False and isinstance(data,dict)
             and isinstance(data.get("posts"),list) and len(data["posts"])<=args["per_page"])
    posts = {}
    for item in data["posts"]:
        _require(isinstance(item,dict) and isinstance(item.get("id"),str) and ID.fullmatch(item["id"])
                 and item["id"] not in posts and isinstance(item.get("create_at"),int)
                 and isinstance(item.get("message"),str))
        posts[item["id"]]=item
    return {"posts":posts}


def request(workspace, channel="", root="", body=None, before="", nonce=""):
    sending = body is not None
    _require(not root or ID.fullmatch(root))
    _require(not before or (ID.fullmatch(before) and channel and not root and not sending))
    _require(not nonce or (sending and NONCE.fullmatch(nonce)))
    _require(not sending or (isinstance(body, str) and body.strip() and len(body) <= 4000))
    site, target, headers, verify = providers._grant(workspace, "mattermost")
    host, *approved = target.split("|")
    _require(channel in approved or (not channel and not root and not sending))

    def call(path, data=None, optional=False):
        return providers._call("GET" if data is None else "POST", host + "/api/v4" + path,
                               headers=headers, json=data, optional=optional)

    user = call("/users/me").get("id", "")
    _require(ID.fullmatch(user))
    teams = []

    def joined():
        if not teams:
            listed = call("/users/me/teams", optional=True)
            teams.append({team.get("id") for team in listed if isinstance(team, dict)
                          and ID.fullmatch(team.get("id") or "") and not team.get("delete_at")}
                         if isinstance(listed, list) else set())
        return teams[0]

    def membership(key):
        base = "/channels/" + key
        member = call(base + "/members/" + user, optional=True)
        if member.get("user_id") != user or member.get("channel_id") != key:
            return None
        item = call(base, optional=True)
        if (item.get("id") == key and item.get("type") in ("O", "P") and not item.get("delete_at")
                and item.get("team_id") in joined()):
            seen, total = member.get("msg_count"), item.get("total_msg_count")
            unread = total - seen if isinstance(seen, int) and isinstance(total, int) and total > seen else 0
            return dict(id=key, title=item.get("display_name") or key, unread=unread)

    if not channel:
        choices = [item for key in approved if (item := membership(key))]
        verify()
        return dict(site_id=site.site_id, rows=choices)

    _require(membership(channel))
    if root:
        parent = call("/posts/" + root)
        _require(parent.get("channel_id") == channel and parent.get("id") == root
                 and not parent.get("root_id") and not parent.get("delete_at"))
    if sending:
        data = dict(channel_id=channel, message=body.strip())
        if root:
            data["root_id"] = root
        if nonce:
            data["pending_post_id"] = nonce
        verify()
        posted = call("/posts", data)
        _require(posted.get("channel_id") == channel and (posted.get("root_id") or "") == root
                 and posted.get("user_id") == user and ID.fullmatch(posted.get("id", "")))
        return dict(site_id=site.site_id, rows=[dict(id=posted["id"])])

    page = "/channels/" + channel + "/posts?per_page=" + str(PAGE) + ("&before=" + before if before else "")
    mcp_workspaces = setting("muster_mattermost_mcp_workspaces") or []
    if isinstance(mcp_workspaces,list) and workspace in mcp_workspaces:
        verify()
        result = _mcp_read(host,headers,channel,root,before)
    else:
        result = call("/posts/" + root + "/thread" if root else page)
    posts = [post for key, post in result["posts"].items()
             if ID.fullmatch(key) and post.get("id") == key and post.get("channel_id") == channel
             and not post.get("delete_at") and ID.fullmatch(post.get("user_id", ""))
             and (not post.get("root_id") or ID.fullmatch(post["root_id"]))
             and (not root or (post.get("root_id") or key) == root)]
    posts.sort(key=lambda p: p["create_at"], reverse=not root)
    authors = {}
    ids = sorted({p["user_id"] for p in posts})
    for start in range(0, len(ids), 100):
        authors.update({p["id"]: p["username"] for p in call("/users/ids", ids[start:start+100])})
    rows = [dict(id=p["id"], channel=channel, root=p.get("root_id") or p["id"],
                 author=authors.get(p["user_id"], "Unknown member"), creation=str(p["create_at"]),
                 body=(p.get("message") or "[Attachment or system update]")[:16000]) for p in posts]
    _require(membership(channel))
    verify()
    if not before:
        try:
            providers._http("POST", host + "/api/v4/channels/members/me/view", headers=headers,
                            json=dict(channel_id=channel))
        except (OSError, ValueError):
            pass
    return dict(site_id=site.site_id, rows=rows)
