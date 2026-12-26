"""Permission-filtered panels. The client selects from server-owned projections, never a query."""
import json
import re
import frappe

KINDS = {
    "Project": ("project_name", "expected_start_date", "expected_end_date", "percent_complete"),
    "Task": ("subject", "priority", "exp_start_date", "exp_end_date", "progress"),
    "Issue": ("subject", "priority", "opening_date", "resolution_date"),
    "Purchase Order": ("supplier", "transaction_date", "schedule_date", "currency", "grand_total"),
    "Purchase Receipt": ("supplier", "posting_date", "currency", "grand_total"),
    "Purchase Invoice": ("supplier", "posting_date", "due_date", "currency", "grand_total"),
    "Supplier Quotation": ("supplier", "transaction_date", "valid_till", "currency", "grand_total"),
    "Sales Order": ("customer", "transaction_date", "delivery_date", "currency", "grand_total"),
    "Delivery Note": ("customer", "posting_date", "currency", "grand_total"),
    "Sales Invoice": ("customer", "posting_date", "due_date", "currency", "grand_total"),
    "Stock Entry": ("stock_entry_type", "posting_date", "from_warehouse", "to_warehouse"),
    "Project Update": ("date", "project"),
    "Material Request": ("title", "material_request_type", "transaction_date", "schedule_date"),
    "Request for Quotation": ("subject", "transaction_date"),
    "Quotation": ("customer_name", "transaction_date", "valid_till", "currency", "grand_total"),
}


def allowed(row):
    result = _project_allowed(row)
    if row.allow_records:
        from muster_enterprise.site_records import self_kinds, self_scope
        result += [kind for kind in self_kinds(row) if kind not in result and kind not in KINDS
                   and kind != "Daily brief" and self_scope(row, kind)]
    return result


def _project_allowed(row):
    if not row.allow_records or not row.erp_project or "erpnext" not in frappe.get_installed_apps():
        return []
    if not frappe.has_permission("Project", "read") or not frappe.get_list(
            "Project", filters={"name":row.erp_project}, limit_page_length=1):
        return []
    result = []
    # A mapped message type has a narrower, group-scoped search path.
    message_type = frappe.db.get_single_value("Muster Settings","whatsapp_type")
    for kind in dict.fromkeys(s.strip() for s in (row.record_kinds or "").splitlines()):
        if kind==message_type:
            continue
        if kind not in KINDS:
            from muster_enterprise.site_records import eligible
            if kind == "Daily brief" or not eligible(kind):
                continue
        if kind == "Purchase Order" and not row.allow_orders:
            continue
        if not frappe.has_permission(kind,"read"):
            continue
        # Company-only documents cannot be assumed to belong to this project.
        if kind not in KINDS or kind == "Project" or frappe.get_meta(kind).has_field("project"):
            result.append(kind)
    if ("Daily brief" in (row.record_kinds or "").splitlines() and
            set(result).intersection({"Issue", "Task", "Purchase Order"})):
        result.append("Daily brief")
    return result


def brief(row):
    from muster_enterprise.api import deny
    kinds = allowed(row)
    if "Daily brief" not in kinds:
        deny()
    today = frappe.utils.today()
    lines = []
    checked = []
    for dt, due, excluded in (
        ("Task", "exp_end_date", ["Completed", "Cancelled", "Template"]),
        ("Purchase Order", "schedule_date", ["Closed", "Completed", "Cancelled", "Delivered", "On Hold"]),
        ("Issue", "opening_date", ["Resolved", "Closed"]),
    ):
        if dt not in kinds:
            continue
        fields = _fields(dt)
        if due not in fields or "status" not in fields:
            continue
        filters = _scope(row, dt)
        filters["status"] = ["not in",excluded]
        filters["docstatus"] = ["!=",2]
        if dt != "Issue":
            filters[due] = ["<",today]
        if dt == "Purchase Order":
            filters.update(docstatus=1,per_received=["<",100])
        title = KINDS[dt][0]
        checked.append({"Task":"overdue tasks","Purchase Order":"late deliveries","Issue":"open issues"}[dt])
        docs = frappe.get_list(dt,filters=filters,fields=["name","status",due]+([title] if title in fields else []),
                               order_by=due+" asc, name asc",limit_page_length=20)
        for d in docs:
            lines.append([dt,d.name,str(d.get(title) or d.name),str(d.get(due) or ""),str(d.status)])
    return dict(title="Daily brief",subtitle=row.workspace_title,kind="brief",status=today,
                columns=json.dumps(["Type","Record","Subject","Date","Status"]),values=json.dumps(lines),
                footer="Showing up to 20 per category · "+", ".join(checked) if checked else "No eligible data sources.",
                updated=str(frappe.utils.now_datetime()))


def _scope(row, kind):
    from muster_enterprise.api import deny
    if kind == "Daily brief" or kind not in allowed(row):
        deny()
    if kind not in _project_allowed(row):
        from muster_enterprise.site_records import self_scope
        return self_scope(row, kind) or deny()
    from muster_enterprise.site_records import project_key
    key = "name" if kind == "Project" else project_key(frappe.get_meta(kind))
    if not key:
        deny()
    filters = {key:row.erp_project}
    if row.erp_company and frappe.get_meta(kind).has_field("company"):
        filters["company"] = row.erp_company
    return filters


def _fields(kind):
    from muster_enterprise import site_records
    defaults = (*KINDS[kind], "status", "company", "project") if kind in KINDS else ()
    return site_records.fields(kind, defaults)


def listing(row, kind, query=""):
    from muster_enterprise.api import deny
    if kind=="Daily brief" and kind in allowed(row):
        return [dict(name="today",title="Daily brief",status="Live",updated=frappe.utils.today())]
    filters = _scope(row,kind)
    if len(query)>120:
        deny()
    fields = _fields(kind)
    from muster_enterprise.site_records import title_key
    title = title_key(kind, KINDS.get(kind))
    search = {}
    if query.strip():
        pattern = "%" + query.strip().replace("%","").replace("_","") + "%"
        search["name"] = ["like", pattern]
        if title in fields:
            search[title] = ["like", pattern]
    columns = ["name","modified"]+[f for f in (title,"status") if f in fields and f != "name"]
    items = frappe.get_list(kind, filters=filters, or_filters=search, fields=columns,
                            order_by="modified desc, name asc", limit_page_length=50)
    return [dict(name=item.name, title=str(item.get(title) or item.name),
                 status=str(item.get("status") or ""),updated=str(item.modified)) for item in items]


def get(row, kind, name):
    from muster_enterprise.api import deny
    if kind=="Daily brief" and name=="today":
        return brief(row)
    from muster_enterprise.site_records import form
    doc = load(row, kind, name)
    editor = form(row, doc) if getattr(frappe.local, "mcp_request", None) else []
    doc.apply_fieldlevel_read_permissions()
    return render(row, kind, name, doc, editor)


def load(row, kind, name, lock=False):
    from muster_enterprise.api import deny
    filters = _scope(row,kind)
    if not name or len(name)>140 or (kind=="Project" and name!=row.erp_project):
        deny()
    if not frappe.get_list(kind,filters={**filters,"name":name},limit_page_length=1):
        deny()
    doc=frappe.get_doc(kind,name,for_update=lock)
    doc.check_permission("read")
    if any(doc.get(k)!=v for k,v in filters.items()):
        deny()
    return doc


def render(row, kind, name, doc, editor):
    fields=_fields(kind)
    meta=frappe.get_meta(kind)
    values=[]
    for key in dict.fromkeys(fields):
        if key=="status" or doc.get(key) in ("",None):
            continue
        field=meta.get_field(key)
        if field and field.fieldtype not in ("Password","HTML","Code","Table","Attach","Attach Image"):
            value = doc.get(key)
            if field.fieldtype == "Date":
                value = str(value)[:10]
            elif field.fieldtype == "Percent":
                value = f"{float(value):g}%"
            elif field.fieldtype == "Currency" and "currency" in fields:
                currency = doc.get("currency") or ""
                value = f"{currency} {float(value):,.2f}".strip()
            values.append([frappe._(field.label or key),str(value)[:500]])
    return dict(title=name, subtitle=kind, kind="record",
                status=str(doc.get("status") or "") if "status" in fields else "",
                columns=json.dumps(["Field","Value"]), values=json.dumps(values),
                editor=json.dumps(editor),footer="Live record · "+row.workspace_title,updated=str(doc.modified))


# Recognise requests without changing record IDs or translating ERP field values.
_TERMS = {
    "pdf": ("पीडीएफ", "पीडीएफ़"), "pptx": ("पीपीटी", "ppt", "presentation"),
    "excel": ("एक्सेल",), "docx": ("वर्ड",),
    "order": ("ऑर्डर", "खरीद आदेश"), "show": ("दिखाओ", "दिखाइए", "दिखा दो", "dikhao", "dikha do", "dikhaiye"),
    "open": ("खोलो", "खोल दें", "खोलिए", "kholo", "khol do"),
    "prepare": ("बनाओ", "बना दो", "बनाइए", "तैयार करो", "banao", "bana do", "banaiye", "taiyar karo"),
}


def request_text(text):
    for term, forms in _TERMS.items():
        text = re.sub(r"(?<![\w-])(?:" + "|".join(map(re.escape, forms)) + r")(?![\w-])", term, text, flags=re.I)
    return text


def indirect(text):
    return bool(re.search(r"(?<!\w)(?:don.t|do not|never|without|how do|how can|can i|how to|"
                          r"mat|nahi|nahin|kaise|मत|नहीं|कैसे|summari[sz]e|translate|forwarded message)(?!\w)", text, re.I))


def intent(text):
    text=request_text(text).lower().strip()
    if indirect(text):
        return None
    if not re.search(r"\b(create|make|generate|prepare|draft|export|fill|give|build|produce|download)\b",text):
        return None
    if re.search(r"\b(handover|hand.over|delivery checklist|receiving checklist)\b",text):
        return "handover"
    if re.search(r"\b(site report|site diary|site log|daily progress report)\b", text):
        return "site"
    if re.search(r"\b(pdf|excel|xlsx|word document|docx|spreadsheet|powerpoint|pptx|slide deck|briefing deck)\b", text):
        return "order"
    return None


def from_chat(user, row, text):
    """Only a specific record or an unambiguous, single visible match can auto-open."""
    from muster_enterprise import api
    if indirect(text):
        return None
    text = request_text(text)
    if re.search(r"\b(drawing|blueprint|dwg|floor plan|structural plan)\b",text,re.I) and re.search(
            r"\b(match|compare|comparison|approved|revision|measure|discrepancy|verify|confirm|latest)\b",text,re.I):
        return ("I can’t verify this against an approved drawing. Open the source record, check the attached plan "
                "and confirm its revision and scale before comparing quantities.",0,{})
    if re.search(r"\b(deliver\w*|receipt|arriv\w*)\b", text, re.I) and re.search(
            r"\b(complete\w*|confirm|mark|accept|sign off|approve)\b",text,re.I):
        return ("I can’t confirm receipt from a purchase order or a supplier’s message. Check the signed delivery slip "
                "and the recorded quantities on the purchase receipt. I haven’t changed the order.",0,{})
    if ("Task" in allowed(row) and re.search(r"\btasks?\b", text,re.I) and
            re.search(r"\b(overdue|late|past due|delayed)\b",text,re.I)):
        if "Daily brief" not in allowed(row):
            return "Open Tasks in Records to check the due dates. This workspace has no daily brief.",0,{}
        tasks = [item for item in json.loads(brief(row)["values"]) if item[0]=="Task"]
        if len(tasks)==1:
            return "Here’s the overdue task. The live record shows its due date and status.",0,dict(record_id=tasks[0][1],record_type="Task")
        return ("Open the daily brief to review overdue tasks." if tasks else "The brief lists no overdue tasks."),0,dict(record_id="today",record_type="Daily brief")
    if re.search(r"\b(daily brief|site brief|needs attention|what is overdue|what.s overdue)\b",text,re.I) and "Daily brief" in allowed(row):
        return "Here’s what needs attention in this project.",0,dict(record_id="today",record_type="Daily brief")
    kind = intent(text)
    if kind and row.allow_documents and api.can_read_orders(row):
        orders=api._visible_orders(row)
        matches=[item for item in orders if re.search(r"(?<![\w-])"+re.escape(item["name"])+r"(?![\w-])",text,re.I)]
        explicit=re.search(r"\b(?:PUR-ORD|PO)[-\d]",text,re.I)
        if not matches and len(orders)==1 and not explicit and re.search(r"\b(order|orders|po|handover|delivery|site)\b",text,re.I):
            matches=orders
        if len(matches)!=1:
            return "Choose a purchase order in Purchase orders, then select the document you need.",0,{}
        order=matches[0]["name"]
        from muster_enterprise import documents
        attachment=documents.prepare(row.name,order,kind)["rows"][0]
        attachment["document_format"]="pptx" if re.search("powerpoint|pptx|slides?|deck",text,re.I) else "xlsx" if re.search("excel|xlsx|spreadsheet",text,re.I) else (
            "docx" if re.search("word|docx",text,re.I) else "pdf")
        attachment["orders_used"]=json.dumps([order])
        return "I prepared a draft from the selected order. No records were changed.",0,attachment
    if not row.allow_records or not re.search(r"\b(open|show|view|pull up|look up)\b",text,re.I):
        return None
    for doctype in sorted(allowed(row),key=len,reverse=True):
        if doctype == "Daily brief":
            continue
        if not re.search(r"\b"+re.escape(doctype)+r"\b",text,re.I):
            continue
        entries=listing(row,doctype)
        exact=[d for d in entries if re.search(r"(?<![\w-])" + re.escape(d["name"]) + r"(?![\w-])", text, re.I)]
        if not exact and len(entries)==1 and not re.search(r"\b[\w]+-[\w-]*\d",text):
            exact=entries
        if len(exact)!=1:
            return "Choose a matching record from Records to open it here.",0,{}
        doc=get(row,doctype,exact[0]["name"])
        return "Here’s the current record.",0,dict(record_id=doc["title"], record_type=doctype)
    return None
