"""Delegated read-only Jira Cloud and Confluence search for one workspace Atlassian site."""

import re

from muster_enterprise.google import _require

API = "https://api.atlassian.com"
SITE = r"[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net"
PROJECT = r"[A-Z][A-Z0-9_]{1,49}"
SPACE = r"[A-Za-z0-9_]{1,100}"
CLOUD = r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"
ISSUE = r"[1-9][0-9]{0,11}"
CONTENT = r"[1-9][0-9]{0,19}"


def target(row):
    site = (getattr(row, "atlassian_site", "") or "").strip().lower()
    project = (getattr(row, "atlassian_project", "") or "").strip()
    space = (getattr(row, "atlassian_space", "") or "").strip()
    if re.fullmatch(SITE, site) and re.fullmatch(PROJECT, project) and (not space or re.fullmatch(SPACE, space)):
        return "|".join((site, project, space))
    return ""


def _parts(value):
    site, project, space = value.split("|")
    _require(re.fullmatch(SITE, site) and re.fullmatch(PROJECT, project) and (not space or re.fullmatch(SPACE, space)))
    return site, project, space


def cloud(value, headers):
    """Return the cloud id whose URL is exactly the workspace site; never pick a first or nearby site."""
    from muster_enterprise.providers import _call
    site, _, space = _parts(value)
    resources = _call("GET", API + "/oauth/token/accessible-resources", headers=headers)
    _require(isinstance(resources, list))
    origin = "https://" + site
    found = [r for r in resources if isinstance(r, dict) and isinstance(r.get("url"), str)
             and r["url"].lower().rstrip("/") == origin]
    ids = {r.get("id") for r in found}
    _require(len(ids) == 1)
    key = ids.pop()
    _require(isinstance(key, str) and re.fullmatch(CLOUD, key))
    scopes = {s for r in found for s in (r.get("scopes") if isinstance(r.get("scopes"), list) else [])}
    _require("read:jira-work" in scopes and (not space or "search:confluence" in scopes))
    return key


def _terms(query):
    # Words only: no quotes, backslashes, operators or wildcards can reach JQL or CQL.
    words = re.sub(r"[^\w]+", " ", query).split()
    text = " ".join(words)[:100].strip()
    _require(text)
    return text


def _jira(key, site, project, text, headers):
    from muster_enterprise import evidence
    from muster_enterprise.providers import _call
    jql = f'project = "{project}" AND text ~ "{text}" ORDER BY updated DESC'
    result = _call("GET", f"{API}/ex/jira/{key}/rest/api/3/search/jql", headers=headers,
                   params={"jql": jql, "fields": "summary,status,project", "maxResults": 10})
    _require(isinstance(result, dict) and isinstance(result.get("issues"), list))
    rows = []
    for issue in result["issues"]:
        fields = issue.get("fields") if isinstance(issue, dict) else None
        name = issue.get("key") if isinstance(issue, dict) else None
        if (not isinstance(fields, dict) or not isinstance(name, str)
                or not re.fullmatch(re.escape(project) + "-" + ISSUE, name)
                or (fields.get("project") or {}).get("key") != project):
            continue
        title = evidence.text(fields.get("summary"))
        status = evidence.text((fields.get("status") or {}).get("name"), 60)
        if title:
            rows.append(dict(id=name, title=title, body=" · ".join(filter(None, ("Jira", name, status))),
                             url=f"https://{site}/browse/{name}"))
    return rows[:10]


def _confluence(key, site, space, text, headers):
    from muster_enterprise import evidence
    from muster_enterprise.providers import _call
    cql = f'space = "{space}" AND type = page AND text ~ "{text}" ORDER BY lastmodified DESC'
    result = _call("GET", f"{API}/ex/confluence/{key}/wiki/rest/api/search", headers=headers,
                   params={"cql": cql, "limit": 10, "expand": "content.space"})
    _require(isinstance(result, dict) and isinstance(result.get("results"), list))
    rows = []
    for item in result["results"]:
        content = item.get("content") if isinstance(item, dict) else None
        if not isinstance(content, dict):
            continue
        page = content.get("id")
        if (content.get("type") != "page" or not isinstance(page, str)
                or not re.fullmatch(CONTENT, page) or (content.get("space") or {}).get("key") != space):
            continue
        title = evidence.text(content.get("title"))
        excerpt = evidence.text(re.sub(r"@@@(?:end)?hl@@@", "", item.get("excerpt") or ""), 200)
        if title:
            rows.append(dict(id=page, title=title, body=" · ".join(filter(None, ("Confluence", space, excerpt))),
                             url=f"https://{site}/wiki/spaces/{space}/pages/{page}"))
    return rows[:10]


def search(value, query, headers):
    site, project, space = _parts(value)
    text = _terms(query)
    key = cloud(value, headers)
    rows = _jira(key, site, project, text, headers)
    if space:
        rows += _confluence(key, site, space, text, headers)
    return rows
