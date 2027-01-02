"""Single-module delivery to a server-pinned, private repository. Never run a checkout on the host."""
import base64
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

import frappe


def matches_repo(repo, full_name, expected_id):
    return bool(repo.get("private") is True and repo.get("id") == int(expected_id)
                and repo.get("full_name") == full_name and repo.get("default_branch") == "main"
                and not repo.get("fork") and not repo.get("archived") and not repo.get("disabled"))


def approved(review, tests, success):
    """The model review: the first gate only. A person's approval is the second (merge_permitted)."""
    return success is True and tests >= 4 and bool(re.match(r"^APPROVE\b", review.strip()))


class AwaitingApproval(Exception):
    """The pull request is open and waits for the rule owner's decision in the Inbox."""


class CodeHostError(RuntimeError):
    """The code host answered with an error. 429 and 5xx are temporary; other codes are refusals."""

    def __init__(self, status, method):
        super().__init__(f"Code host returned {status} for {method}")
        self.status = status
        self.transient = status == 429 or status >= 500


def auto_merge(rule):
    """An administrator listed this rule under "Merge without asking a person (not recommended)"."""
    site = frappe.get_single("Muster Settings")
    rows = getattr(site, "auto_merge_rules", None)
    return any(getattr(row, "rule", None) == rule.name for row in (rows if isinstance(rows, (list, tuple)) else []))


def merge_permitted(rule, state):
    """The rule owner approved this exact head in the Inbox, or an administrator turned on auto-merge."""
    decision = state.get("approval") or {}
    person = (decision.get("decision") == "approved" and decision.get("by") == rule.employee
              and bool(state.get("head")) and decision.get("head") == state.get("head"))
    return person or auto_merge(rule)


def source(text):
    text = text.strip()
    if text.startswith("```") and text.endswith("```"):
        text = text.partition("\n")[2][:-3].strip()
    if not text or len(text) > 7000 or "\0" in text:
        raise ValueError("Invalid module")
    return text + "\n"


def incomplete_suite(log):
    """A test parser failure is not evidence of an implementation failure."""
    return bool(re.search(r"(?m)^# (?:file://)?/job/index[.]test[.]mjs:\d+",log or "")
                and "SyntaxError:" in log)


def repairable(state):
    return bool(state.get("files",{}).get("index.test.mjs") and not state.get("tests")
                and not any(state.get(k) for k in ("review","passed","head","pr","merged","release"))
                and state.get("suite_repairs",0)<2 and incomplete_suite(state.get("log")))


def check(files, image):
    if set(files) != {"index.mjs", "index.test.mjs"} or not re.fullmatch(r"sha256:[a-f0-9]{64}",image):
        raise ValueError("Unknown files or environment")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        folder.chmod(0o755)
        for name, value in files.items():
            path = folder / name
            path.write_text(value)
            path.chmod(0o444)
        args = ["docker","run","--pull=never","--rm","--network=none","--read-only","--cap-drop=ALL",
                "--security-opt=no-new-privileges","--pids-limit=36","--memory=192m","--cpus=1",
                "--user=65534:65534","--mount",f"type=bind,src={folder},dst=/job,readonly","--workdir=/job",
                image,"node","--test","--test-reporter=tap","index.test.mjs"]
        with tempfile.TemporaryFile() as log:
            proc = subprocess.run(args,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT,timeout=35)
            log.seek(0)
            output=log.read(32768).decode(errors="replace")
    counts=dict(re.findall(r"^# (pass|fail|skipped|todo|cancelled|tests) (\d+)$", output, re.M))
    n=int(counts.get("pass",0))
    ok=(proc.returncode==0 and n>0 and n==int(counts.get("tests",0)) and counts.get("fail")=="0"
        and all(counts.get(k)=="0" for k in ("skipped","todo","cancelled")))
    return ok,n,output[:2400]


class Repository:
    def __init__(self, rule, guard):
        self.rule,self.guard=rule,guard
        self.name=rule.repository
        self.base="https://api.github.com/repos/"+self.name
        import requests
        self.session=requests.Session()
        self.session.trust_env=False
        self.session.headers.update({"Authorization":"Bearer "+os.environ.get("GH_TOKEN",""),"Accept":"application/vnd.github+json"})

        self.verify()

    def api(self, suffix="", method="GET", **payload):
        self.guard()
        import requests
        if suffix and (not suffix.startswith("/") or ".." in suffix or "://" in suffix):
            raise PermissionError("Invalid repository path")
        for attempt in range(5):
            try:
                response=self.session.request(method,self.base+suffix,json=payload or None,
                                              allow_redirects=False,timeout=(4,18))
                break
            except requests.ConnectTimeout:
                if attempt==4:raise ConnectionError("Code host unavailable")
            except requests.ConnectionError:
                if method!="GET" or attempt==4:raise ConnectionError("Check repository state")
        if not 200 <= response.status_code < 300:
            raise CodeHostError(response.status_code, method)
        return response.json() if response.content else {}

    def verify(self):
        rule=self.rule
        grant=frappe.conf.get("muster_private_delivery") or {}
        if not (os.environ.get("GH_TOKEN") and re.fullmatch(r"[A-Za-z0-9-]+/[a-zA-Z0-9._-]+",self.name)
                and grant.get("repository")==self.name and str(grant.get("id"))==str(rule.repository_id)
                and grant.get("workspace")==rule.workspace and grant.get("employee")==rule.employee
                and grant.get("tag")==rule.version_tag and rule.ship and grant.get("release") is True):
            raise frappe.PermissionError("No delivery grant")
        info=self.api()
        if not matches_repo(info,self.name,rule.repository_id) or not info.get("permissions",{}).get("push"):
            raise frappe.PermissionError("Repository changed")
        return info

    def initial(self):
        base=self.api("/git/ref/heads/main")["object"]["sha"]
        if base!=(frappe.conf.muster_private_delivery or {}).get("base"):
            raise frappe.PermissionError("Unexpected starting revision")
        entries=self.api("/git/trees/"+base+"?recursive=1")
        if entries.get("truncated") or any(e["path"] not in ("README.md","LICENSE") for e in entries["tree"]):
            raise frappe.PermissionError("Only a fresh private module repository is supported")
        return base,self.api("/git/commits/"+base)["tree"]["sha"]

    def open_pull_request(self, state, save):
        """Commit the tested files to a work branch and open (or find) its pull request. Never merges."""
        base=state["base"]
        branch="work/"+state["event"][:18]
        files=state["files"]
        self.verify()
        if "head" not in state:
            tree=self.api("/git/trees","POST",base_tree=state["tree"],tree=[
                dict(path=k,mode="100644",type="blob",content=v) for k,v in files.items()])["sha"]
            head=self.api("/git/commits","POST",message=state["title"],tree=tree,parents=[base])["sha"]
            state.update(head=head,built_tree=tree);save()
        head=state["head"]
        refs=self.api("/git/matching-refs/heads/"+branch)
        if not refs:
            self.api("/git/refs","POST",ref="refs/heads/"+branch,sha=head)
        elif len(refs)!=1 or refs[0]["object"]["sha"]!=head:
            raise frappe.PermissionError("Branch drift")
        if "pr" not in state:
            prs=self.api("/pulls?state=all&head="+self.name.split("/")[0]+":"+branch)
            pr=prs[0] if prs else self.api("/pulls","POST",title=state["title"],head=branch,base="main",
                body=f'Isolated module with {state["tests"]} passing checks. The model review passed; a person approves '
                     f'the merge in Muster.\n\nERP task {state["task"]}.')
            if pr["head"]["sha"]!=head or pr["base"]["sha"]!=base:
                raise frappe.PermissionError("Unexpected PR revisions")
            state.update(pr=pr["number"],pr_url=pr["html_url"]);save()
        path="/pulls/"+str(state['pr'])
        pr=self.api(path)
        if pr["head"]["sha"]!=head or pr["base"]["ref"]!="main":
            raise frappe.PermissionError("Pull request changed")
        if not pr["merged"] and not state.get("status_posted"):
            for name,text in files.items():
                item=self.api("/contents/"+name+"?ref="+head)
                if base64.b64decode(item["content"])!=text.encode():
                    raise frappe.PermissionError("Content changed")
            self.api("/statuses/"+head,"POST",state="success",context="Muster / isolated Node tests",
                     description=f'{state["tests"]} passed; independent review accepted')
            state.update(status_posted=True);save()
        return pr

    def publish(self, state, save):
        # Each network side effect can be reconciled from the exact branch, commit and tag.
        base,tag,files=state["base"],self.rule.version_tag,state["files"]
        pr=self.open_pull_request(state,save)
        head,path=state["head"],"/pulls/"+str(state['pr'])
        if not pr["merged"]:
            if not approved(state["review"],state["tests"],state["passed"]):
                raise frappe.PermissionError("Review gate failed")
            # Human approval before any merge to the default branch, unless an administrator opted out.
            if not merge_permitted(self.rule,state):
                raise AwaitingApproval()
            for name,text in files.items():
                item=self.api("/contents/"+name+"?ref="+head)
                if base64.b64decode(item["content"])!=text.encode():
                    raise frappe.PermissionError("Content changed")
            self.verify()
            if self.api("/git/ref/heads/main")["object"]["sha"]!=base:
                raise frappe.PermissionError("Base changed")
            merged=self.api(path+"/merge","PUT",sha=head,merge_method="merge",commit_title=state["title"])
            if not merged.get("merged"):
                raise RuntimeError("Merge was not confirmed")
            pr=self.api(path)
        sha=pr["merge_commit_sha"]
        if (not pr["merged"] or self.api("/git/ref/heads/main")["object"]["sha"]!=sha
            or self.api("/git/commits/"+sha)["tree"]["sha"]!=state["built_tree"]):
            raise frappe.PermissionError("Merge tree did not match tested files")
        state.update(merged=sha);save()
        self.verify()
        releases=self.api("/releases?per_page=100")
        release=next((r for r in releases if r['tag_name']==tag),None)
        if not release:
            tags=self.api("/git/matching-refs/tags/"+tag)
            if tags:raise frappe.PermissionError("Existing tag without approved release")
            release=self.api("/releases","POST",tag_name=tag,target_commitish=sha,name=state["title"]+" · "+tag,
                draft=False,prerelease=False,body=f'Private module release for {state["task"]}.\n\n{state["tests"]} checks passed. Reviewed in #{state["pr"]}.')
        verified=self.api("/releases/"+str(release["id"]))
        if verified["draft"] or verified["tag_name"]!=tag or self.api("/git/ref/tags/"+tag)["object"]["sha"]!=sha:
            raise RuntimeError("Release verification failed")
        state.update(release=verified["html_url"],tag=tag);save()
