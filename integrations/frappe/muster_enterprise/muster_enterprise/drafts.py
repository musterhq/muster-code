"""Private workspace documents with append-only revisions and explicit exports."""

import base64
import re
from html import escape

import frappe

from muster_enterprise import api, print_pack

DRAFT = "Muster Draft"
REVISION = "Muster Draft Revision"
TEXT = {"letter": "Letter", "report": "Report", "minutes": "Meeting minutes", "email": "Unsent email"}
KINDS = (*TEXT, "sheet", "slides")
META = ["name", "draft", "draft_kind", "draft_title", "recipient", "remarks", "creation"]


def _scope(workspace):
    site, user, row = api.access(workspace, "Drafts")
    if row.name != workspace or not row.allow_drafts:
        api.deny()
    return site, dict(site_id=site.site_id, workspace=workspace, owner=user)


def _head(scope, draft, lock=False):
    if not isinstance(draft, str) or not draft or len(draft) > 140:
        api.deny()
    head = frappe.db.get_value(DRAFT, dict(scope, name=draft), ["name", "draft_kind", "current_revision"],
                               as_dict=True, for_update=lock)
    if not head:
        api.deny()
    return head


def _row(rev):
    return dict(id=rev.draft, kind=rev.draft_kind, title=rev.draft_title, recipient=rev.recipient or "",
                remarks=rev.remarks or "", base=rev.name, updated=str(rev.creation))


def _result(site, revision):
    return dict(site_id=site.site_id, rows=[dict(_row(revision), body=revision.body or "")])


def list_drafts(workspace, project=""):
    site, scope = _scope(workspace)
    filters = dict(scope)
    if project:
        from muster_enterprise.projects import scope as authorize
        authorize(workspace, project)
        filters["project"] = project
    heads = frappe.get_all(DRAFT, filters=filters, fields=["name", "current_revision"])
    current = {head.current_revision: head.name for head in heads if head.current_revision}
    if not current:
        return dict(site_id=site.site_id, rows=[])
    revisions = frappe.get_all(REVISION, filters=dict(scope, name=["in", list(current)]), fields=META,
                               order_by="creation desc, name desc")
    return dict(site_id=site.site_id, rows=[dict(_row(r), body="") for r in revisions if current[r.name] == r.draft])


def history(workspace, draft):
    site, scope = _scope(workspace)
    head = _head(scope, draft)
    revisions = frappe.get_all(REVISION, filters=dict(scope, draft=head.name, draft_kind=head.draft_kind),
                               fields=META, order_by="creation desc, name desc")
    return dict(site_id=site.site_id, rows=[_row(r) for r in revisions])


def _revision(workspace, draft, revision):
    site, scope = _scope(workspace)
    head = _head(scope, draft)
    if not isinstance(revision, str) or len(revision) > 140:
        api.deny()
    rev = frappe.db.get_value(REVISION, dict(scope, name=revision or head.current_revision,
                                            draft=head.name, draft_kind=head.draft_kind),
                              [*META, "body"], as_dict=True)
    if not rev:
        api.deny()
    return site, rev


def load(workspace, draft, revision=""):
    return _result(*_revision(workspace, draft, revision))


def save(workspace, kind, title, recipient, body, remarks, draft="", base="", project=""):
    site, scope = _scope(workspace)
    for value, limit in ((title, 140), (recipient, 500), (body, 50000), (remarks, 4000)):
        if (not isinstance(value, str) or len(value) > limit
                or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", value)):
            frappe.throw("Check the length and characters in your draft.", frappe.PermissionError)
    if not title.strip() or kind not in KINDS or not isinstance(draft, str) or not isinstance(base, str):
        api.deny()
    # Ownership is supplied by the current Frappe session on both inserts.
    fields = dict(workspace=workspace, site_id=site.site_id, draft_kind=kind)
    if project:
        from muster_enterprise.projects import scope as authorize
        authorize(workspace, project)
        fields["project"] = project
    if draft:
        head = _head(dict(scope, project=project) if project else scope, draft, lock=True)
        if not base or head.current_revision != base or head.draft_kind != kind:
            frappe.throw("This draft changed. Reopen it before saving your edits.", frappe.PermissionError)
    else:
        if base:
            api.deny()
        head = frappe.get_doc(dict(doctype=DRAFT, **fields)).insert(ignore_permissions=True)
    rev = frappe.get_doc(dict(doctype=REVISION, draft=head.name, draft_title=title.strip(),
                              recipient=recipient.strip(), body=body, remarks=remarks, **fields))
    rev.insert(ignore_permissions=True)
    # The new immutable revision and the pointer commit together.
    frappe.db.set_value(DRAFT, head.name, {"current_revision": rev.name})
    return _result(site, rev)


def _content(site, rev):
    return dict(company=site.organisation_name or "", title=rev.draft_title, kind=TEXT[rev.draft_kind],
                date=print_pack._date(str(rev.creation)), recipient=rev.recipient or "",
                source=f"Revision {rev.name}   /   {print_pack._date(str(rev.creation), True)}",
                lines=(rev.body or "").splitlines())


def _word(data):
    p = print_pack
    doc = p._stationery(data["company"], data["title"], data["source"])
    kicker = p._paragraph(doc, after=9)
    p._tabs(kicker, -171)
    p._run(kicker, data["kind"].upper() + "\t" + data["date"], 9, p.TEAL, True)
    p._run(p._paragraph(doc, after=15), data["title"], 24, bold=True, serif=True)
    if data["recipient"]:
        recipient = p._paragraph(doc, after=19)
        p._run(recipient, "To   ", 10, p.SLATE, True)
        p._run(recipient, data["recipient"], 11)
    for line in data["lines"]:
        paragraph = p._paragraph(doc, after=5, keep=False)
        paragraph.paragraph_format.keep_together = False
        paragraph.paragraph_format.line_spacing = 1.3
        paragraph.paragraph_format.widow_control = True
        p._run(paragraph, line, 11)
    return p._save(doc)


def _pdf(data):
    from weasyprint import HTML

    def no_fetch(*args, **kwargs):
        raise ValueError("External print resources disabled")

    recipient = f"<p><b>To</b> &nbsp; {escape(data['recipient'])}</p>" if data["recipient"] else ""
    body = "".join(f"<p>{escape(line) or '&#160;'}</p>" for line in data["lines"])
    css = """
        h1 { max-width: 100%; font-size: 24pt; margin: 3mm 0 5mm; }
        main { margin-top: 7mm; font-size: 11pt; line-height: 1.45; }
        p { white-space: pre-wrap; margin: 0 0 1.8mm; orphans: 2; widows: 2; }
    """
    html = f"""<!doctype html><html><head><meta charset="utf-8"><title>{escape(data['title'])}</title>
        <style>{print_pack._CSS}{css}</style></head><body>
        <header><div><strong>{escape(data['company'])}</strong><b>DRAFT</b></div></header>
        <footer>{escape(data['source'])}</footer>
        <div class="label pair"><span>{data['kind'].upper()}</span><span>{escape(data['date'])}</span></div>
        <h1>{escape(data['title'])}</h1>{recipient}<main>{body}</main></body></html>"""
    return HTML(string=html, url_fetcher=no_fetch).write_pdf()


def export(workspace, draft, revision, format):
    site, rev = _revision(workspace, draft, revision)
    if rev.draft_kind not in TEXT or format not in ("pdf", "docx"):
        api.deny()
    data = _content(site, rev)
    binary = (_pdf if format == "pdf" else _word)(data)
    frappe.db.rollback()
    current, live = _revision(workspace, draft, revision)
    if current.site_id != site.site_id or live.name != rev.name or len(binary) > 9 * 1024 * 1024:
        api.deny()
    filename = f"draft-{rev.draft_kind}-{rev.name}.{format}"
    return dict(site_id=site.site_id, rows=[dict(data=base64.b64encode(binary).decode(), filename=filename)])
