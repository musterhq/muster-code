"""Regenerate draft files from a live permission-filtered purchase order."""

import base64
import hashlib
import json
import re
from decimal import Decimal, InvalidOperation
from html import escape
from io import BytesIO

import frappe
from cryptography.fernet import Fernet, InvalidToken
from frappe.utils.password import get_encryption_key

from muster_enterprise import api

TITLES = {"order": "Purchase order", "handover": "Delivery handover", "site": "Site materials schedule"}
LIFETIME = 7 * 24 * 60 * 60


def _require(ok):
    if not ok:
        frappe.throw("This draft is unavailable or changed. Check access and prepare again.", frappe.PermissionError)


def _text(value):
    if value is None:
        return ""
    # Keep XML-safe, single-line text. Never interpret source data as markup.
    return " ".join("".join(c for c in str(value) if c.isprintable() or c.isspace()).split())


def _number(value, money=False):
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        _require(False)
    _require(number.is_finite() and abs(number.adjusted()) <= 30)
    result = format(number, "f")
    if "." in result:
        result = result.rstrip("0").rstrip(".")
    if money:
        integer, _, fraction = result.partition(".")
        return integer + "." + fraction.ljust(2, "0")
    return result


def _snapshot(order, kind, row):
    _require(kind in TITLES and isinstance(order, str) and 0 < len(order) <= 140)
    doc = frappe.get_doc("Purchase Order", order)
    doc.check_permission("read")
    _require(doc.name == order and row.erp_project and doc.project == row.erp_project
             and (not row.erp_company or doc.company == row.erp_company))
    doc.apply_fieldlevel_read_permissions()
    items = doc.get("items")
    _require(items and len(items) <= 1000)
    title = f"{TITLES[kind]} · {_text(doc.name)}"
    subtitle = " · ".join(_text(doc.get(field)) for field in ("company", "supplier", "project", "transaction_date")
                           if doc.get(field))
    columns = ["Item", "Quantity", "Unit"]
    if kind == "order":
        currency = _text(doc.get("currency"))
        _require(re.fullmatch("[A-Z]{3}", currency))
        columns.extend([f"Rate ({currency})", f"Amount ({currency})"])
    else:
        columns.extend(["Due", "Received" if kind == "handover" else "Warehouse"])
    values = []
    for item in items:
        _require(not item.get("project") or item.get("project") == row.erp_project)
        name = _text(item.get("item_name") or item.get("item_code"))
        unit = _text(item.get("uom"))
        _require(name and unit)
        line = [name, _number(item.get("qty")), unit]
        if kind == "order":
            line.extend([_number(item.get("rate"), True), _number(item.get("amount"), True)])
        else:
            line.extend([_text(item.get("schedule_date")), _text(item.get(
                "received_qty" if kind == "handover" else "warehouse"))])
        values.append(line)

    total = None
    if kind == "order":
        subtotal = _number(sum(Decimal(v[4]) for v in values), True)
        total = _number(doc.get("grand_total"), True)
        footer = f"Items {currency} {subtotal} · Grand total {currency} {total}"
    elif kind == "handover":
        footer = "Confirm quantities and condition at handover. This draft does not confirm receipt."
    else:
        footer = "Planned materials from the purchase order. Verify actual deliveries on site."
    return dict(title=title, subtitle=subtitle, kind=kind, status="DRAFT",
                source_id=doc.name, source_type="Purchase Order", supplier=_text(doc.get("supplier")),
                columns=columns, values=values, footer=footer, updated=_text(doc.modified), grand_total=total)


def _digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def _access(workspace):
    site, user, row = api.access(workspace, "Orders")
    _require(row.name == workspace and row.allow_orders and row.allow_documents)
    return site, row, _digest(["muster-po-draft-v1", site.site_id, user, workspace])


def prepare(workspace, order, kind):
    site, row, binding = _access(workspace)
    snapshot = _snapshot(order, kind, row)
    claims = json.dumps([binding, order, kind, _digest(snapshot)], ensure_ascii=False).encode()
    token = Fernet(get_encryption_key()).encrypt(claims).decode()
    return dict(site_id=site.site_id, rows=[dict(document_id=token, document_title=snapshot["title"])])


def _open(workspace, token):
    site, row, binding = _access(workspace)
    _require(isinstance(token, str) and len(token) <= 2048 and re.fullmatch(r"[a-zA-Z0-9_-]+={0,2}", token))
    try:
        claims = Fernet(get_encryption_key()).decrypt(token.encode(), ttl=LIFETIME)
        original, order, kind, revision = json.loads(claims)
    except (InvalidToken, ValueError, TypeError):
        _require(False)
    _require(original == binding)
    data = _snapshot(order, kind, row)
    _require(_digest(data) == revision)
    return site, data


def document(workspace, document, format="preview"):
    _require(format in ("preview", "pdf", "docx", "xlsx"))
    site, data = _open(workspace, document)
    if format == "preview":
        data.pop("grand_total")
        return dict(site_id=site.site_id, rows=[dict(data, columns=json.dumps(data["columns"], ensure_ascii=False),
                                                    values=json.dumps(data["values"], ensure_ascii=False))])
    binary = {"pdf": _pdf, "docx": _word, "xlsx": _sheet}[format](data)
    _require(len(binary) <= 9 * 1024 * 1024)
    # Rendering may take seconds. Discard the read snapshot before release.
    frappe.db.rollback()
    _open(workspace, document)
    filename = f"draft-{data['kind']}-{_digest(data)[:10]}.{format}"
    return dict(site_id=site.site_id, rows=[dict(data=base64.b64encode(binary).decode(), filename=filename)])


def _pdf(data):
    from weasyprint import HTML

    def cells(line, tag):
        return "".join(f"<{tag}>{escape(value)}</{tag}>" for value in line)

    def refuse_url(*args, **kwargs):
        raise ValueError("No external resources")

    header = cells(data["columns"], "th")
    body = "".join("<tr>" + cells(line, "td") + "</tr>" for line in data["values"])
    css = """
    @page { size: A4; margin: 22mm 17mm 20mm;
      @top-left { content: "DRAFT"; color: #995421; font: bold 10pt sans-serif; }
      @bottom-right { content: counter(page) " / " counter(pages); font: 9pt sans-serif; } }
    body { margin: 0; color: #182e39; font: 10pt/1.45 sans-serif; overflow-wrap: anywhere; }
    h1 { font-size: 18pt; line-height: 1.25; margin: 0 0 3mm; }
    p { margin: 0 0 6mm; color: #4f6169; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th, td { text-align: left; padding: 2.5mm 1.7mm; vertical-align: top; border-bottom: 0.3mm solid #d3dcdf; }
    th { background: #e7eff1; font-size: 9pt; }
    th:first-child { width: 32%; }
    th:nth-child(2),td:nth-child(2) { text-align: right; width: 12%; }
    th:nth-child(3) { width: 11%; }
    .order :is(td, th):nth-child(n+4) { text-align: right; }
    footer { margin-top: 5mm; font-weight: bold; break-inside: avoid; }
    """
    html = f"""<!doctype html><meta charset="utf-8"><style>{css}</style>
        <h1>{escape(data['title'])}</h1><p>{escape(data['subtitle'])}<br>
        Source updated {escape(data['updated'])}</p>
        <table class="{data['kind']}"><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table>
        <footer>{escape(data['footer'])}</footer>"""
    return HTML(string=html, url_fetcher=refuse_url).write_pdf()


def _word(data):
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.shared import Inches, Pt

    doc = Document()
    section = doc.sections[0]
    section.header.paragraphs[0].add_run("DRAFT").bold = True
    section.left_margin = section.right_margin = Inches(0.8)
    style = doc.styles["Normal"]
    style.font.name, style.font.size = "Times New Roman", Pt(11)
    doc.add_heading(data["title"], level=0)
    doc.add_paragraph(data["subtitle"])
    doc.add_paragraph("Source updated " + data["updated"])
    table = doc.add_table(rows=0, cols=5)
    table.autofit = False
    table.style = "Light Shading Accent 1"
    widths = (2.3, 0.85, 0.75, 1.35, 1.55)
    for column, width in zip(table.columns, widths):
        column.width = Inches(width)
    for index, line in enumerate([data["columns"], *data["values"]]):
        row = table.add_row()
        props = row._tr.get_or_add_trPr()
        props.append(OxmlElement("w:cantSplit"))
        if index == 0:
            props.append(OxmlElement("w:tblHeader"))
        for n, (cell, value) in enumerate(zip(row.cells, line)):
            cell.width = Inches(widths[n])
            cell.text = value
            paragraph = cell.paragraphs[0]
            paragraph.paragraph_format.space_before = Pt(3)
            paragraph.paragraph_format.space_after = Pt(3)
            if n == 1 or (data["kind"] == "order" and n > 2):
                paragraph.alignment = 2
    footer = doc.add_paragraph()
    footer.paragraph_format.space_before = Pt(9)
    footer.add_run(data["footer"]).bold = True
    output = BytesIO()
    doc.save(output)
    return output.getvalue()


def _sheet(data):
    import xlsxwriter

    output = BytesIO()
    book = xlsxwriter.Workbook(output, {"in_memory": True, "strings_to_formulas": False,
                                        "strings_to_urls": False})
    sheet = book.add_worksheet("Draft")
    sheet.hide_gridlines(2)
    sheet.set_paper(9)
    sheet.fit_to_pages(1, 0)
    sheet.set_footer("&LDRAFT&R&P / &N")
    sheet.repeat_rows(0, 3)
    sheet.freeze_panes(4, 1)
    title = book.add_format({"bold": True, "font_size": 15, "font_color": "#143745", "text_wrap": True})
    meta = book.add_format({"font_color": "#445E69", "text_wrap": True})
    head = book.add_format({"bg_color": "#173D4C", "font_color": "#FFFFFF", "bold": True})
    text = book.add_format({"valign": "vcenter", "text_wrap": True})
    number = book.add_format({"font_color": "#175C9C", "num_format": "General"})
    money = book.add_format({"font_color": "#175C9C", "num_format": "#,##0.00######"})
    calculated = book.add_format({"num_format": "#,##0.00######", "bold": True})
    widths = (38, 14, 13, 19, 22)
    for n, width in enumerate(widths):
        sheet.set_column(n, n, width)
    for i, (value, style) in enumerate([("DRAFT   /   " + data["title"], title),
                                        (data["subtitle"], meta), ("Source updated " + data["updated"], meta)]):
        sheet.merge_range(i, 0, i, 4, "", style)
        sheet.write_string(i, 0, value, style)
        sheet.set_row(i, (27 if i == 0 else 18) * (1 + len(value) // 80))
    for col, label in enumerate(data["columns"]):
        sheet.write_string(3, col, label, head)
    sheet.set_row(3, 24)
    order = data["kind"] == "order"
    for i, line in enumerate(data["values"], 4):
        sheet.set_row(i, max(24, 17 * max(1 + len(v) // (widths[n] - 3) for n, v in enumerate(line))))
        for col, value in enumerate(line):
            if col == 1 or (order and col == 3):
                sheet.write_number(i, col, float(value), number if col == 1 else money)
            elif order and col == 4:
                amount = Decimal(value)
                # Preserve ERP adjustments and rounding. Only use multiplication
                # where the source numbers reproduce the exact line amount.
                if Decimal(line[1]) * Decimal(line[3]) == amount:
                    sheet.write_formula(i, col, f"=B{i+1}*D{i+1}", calculated, float(amount))
                else:
                    sheet.write_number(i, col, float(amount), money)
            else:
                sheet.write_string(i, col, value, text)
    end = len(data["values"]) + 4
    if order:
        subtotal = sum(Decimal(v[4]) for v in data["values"])
        grand = Decimal(data["grand_total"])
        for offset, label in enumerate(("Items", "Other charges / adjustments", "Grand total")):
            sheet.merge_range(end + offset, 0, end + offset, 3, label, meta)
            sheet.set_row(end + offset, 21)
        sheet.write_formula(end, 4, f"=SUM(E5:E{end})", calculated, float(subtotal))
        sheet.write_number(end + 1, 4, float(grand - subtotal), money)
        sheet.write_formula(end + 2, 4, f"=SUM(E{end+1}:E{end+2})", calculated, float(grand))
    else:
        sheet.write_string(end, 0, "Material lines", meta)
        sheet.write_formula(end, 1, f"=COUNTA(A5:A{end})", None, len(data["values"]))
        sheet.merge_range(end + 1, 0, end + 1, 4, data["footer"], meta)
        sheet.set_row(end + 1, 35)
    book.close()
    return output.getvalue()
