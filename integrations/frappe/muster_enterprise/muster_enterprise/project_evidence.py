"""Read-only project evidence. Registered as a Flow tool only where Frappe Flow exists (v16).

On a site without Flow (every v15 site) `inspect_evidence` is the same check without the Flow decorator."""
import hashlib
import frappe
from muster_enterprise import api, records, drawings

try:
    from frappe.flow.lib.tool import tool, ToolContext
except ImportError:  # Frappe v15 has no Flow. Nothing reads the flow_tools hook there.
    tool = ToolContext = None


def inspect_evidence(project: str, doctype: str, record: str, user: str) -> dict:
    """Inspect a named project record and its visible attachments. For construction use the Unit Inspection ID. Reports evidence references, PDF page counts and exact reference matches."""
    if user != frappe.session.user or user in ("Guest", "Administrator") or not project:
        api.deny()
    eligible = [row for row in api.workspaces(user) if row.erp_project == project and row.allow_records
                and row.allow_drawings and row.allow_agent and row.allow_projects and doctype in records.allowed(row)]
    if not eligible or not frappe.has_permission("Project", "read", doc=project):
        api.deny()
    doc = records.load(eligible[0], doctype, record)
    doc.apply_fieldlevel_read_permissions()
    info = {k: str(doc.get(k))[:180] for k in ("name","status","outcome","evidence_ref") if doc.get(k)}
    ref = info.get("evidence_ref")
    files = []
    for kind,name in ((doctype,record),("Project",project)):
        for item in frappe.get_all("File",filters=dict(attached_to_doctype=kind,attached_to_name=name,is_folder=0),
                                   pluck="name",limit_page_length=25):
            f = frappe.get_doc("File",item)
            if f.is_remote_file or not f.is_downloadable():
                continue
            entry = dict(file=f.file_name,attached_to=kind)
            if drawings.eligible(f,kind,name) and f.file_name.lower().endswith(".pdf") and 0 < f.file_size <= 12000000:
                import pypdfium2 as pdf
                data = f.get_content()
                with pdf.PdfDocument(data) as reader:
                    pages = min(30,len(reader))
                    entry.update(pages=len(reader),examined=pages,digest=hashlib.sha256(data).hexdigest()[:12])
                    if ref:
                        entry["reference_in_text"] = any(ref in reader[i].get_textpage().get_text_bounded() for i in range(pages))
            files.append(entry)
    return dict(record=info,files=files,scope="Employee-visible record and project files only. Text matches do not certify the work.")


def _flow_tool(project: str, doctype: str, record: str, *, ctx: "ToolContext") -> dict:
    return inspect_evidence(project, doctype, record, ctx.user)


_flow_tool.__doc__ = inspect_evidence.__doc__
_flow_tool.__name__ = _flow_tool.__qualname__ = "inspect_project_evidence"
# The flow_tools hook names this attribute. Flow reads the signature, so keep `ctx` keyword-only.
inspect_project_evidence = tool(_flow_tool) if tool else _flow_tool
