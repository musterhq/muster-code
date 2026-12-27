"""A4 purchasing and receiving stationery from a permission-filtered snapshot."""

import re
from datetime import datetime
from decimal import Decimal
from html import escape
from io import BytesIO

NAVY, TEAL, SLATE = "10283F", "00796D", "536879"
RULE, WASH = "CAD6DB", "EAF2F2"
TITLES = {"order": "Purchase order", "handover": "Delivery handover", "site": "Site materials schedule"}


def _date(value, time=False):
    if not value:
        return ""
    try:
        d = datetime.fromisoformat(str(value))
    except ValueError:
        return str(value)
    return f"{d.day} {d:%b %Y}" + (f"  {d:%H:%M:%S}" if time else "")


def _money(value):
    number = Decimal(value)
    return format(number, f",.{max(2, -number.as_tuple().exponent)}f")


def _form(data):
    kind = data["kind"]
    order = kind == "order"
    reference = data["source_id"]
    company = data.get("company") or ""
    meta = [(k, v) for k, v in (("Supplier", data.get("supplier")), ("Project", data.get("project")),
                                ("Order date", _date(data.get("transaction_date")))) if v]
    totals = []
    lines = []
    if order:
        currency = data.get("currency")
        if not currency:
            match = re.search(r"\(([A-Z]{3})\)", data["columns"][-1])
            currency = match[1] if match else ""
        headers = ["Item", "Quantity", "Unit", "Unit rate", "Amount"]
        widths = [64, 20, 16, 34, 38]
        numeric = {1, 3, 4}
        subtotal = sum(Decimal(row[4]) for row in data["values"])
        grand = Decimal(data["grand_total"])
        totals.append(("Item subtotal", _money(subtotal)))
        if subtotal != grand:
            totals.append(("Other charges and adjustments", _money(grand - subtotal)))
        totals.append((f"Grand total ({currency})", _money(grand)))
        for item, qty, unit, rate, amount in data["values"]:
            lines.append([item, qty, unit, _money(rate), _money(amount)])
        heading, instruction = "Procurement review", "Check quantities, rates and adjustments against the supplier’s quotation."
        caption = f"Amounts in {currency}"
    else:
        handover = kind == "handover"
        headers = ["Item", "Qty", "Unit", "Due", "Received" if handover else "Warehouse", "Qty checked", "Condition"]
        widths = [43, 14, 13, 25, 24, 22, 31]
        numeric = {1, 4} if handover else {1}
        for item, qty, unit, due, detail in data["values"]:
            lines.append([item, qty, unit, _date(due), detail, "", ""])
        heading = "Exceptions and follow-up"
        instruction = "Record shortages, damage or substitutions and the action needed for each item."
        caption = "Received quantities from the order" if handover else "Planned quantities"
    return dict(order=order, title=TITLES[kind], company=company, reference=reference, meta=meta,
                updated=_date(data["updated"], True), headers=headers, widths=widths,
                numeric=numeric, lines=lines, totals=totals, heading=heading, instruction=instruction,
                caption=caption, signer="Reviewed by" if order else "Checked by",
                count=f"{len(lines)} item" + ("s" if len(lines) != 1 else ""))


_CSS = """
@page {
  size: A4; margin: 30mm 19mm 24mm;
  @top-center { content: element(letterhead); width: 100%; }
  @bottom-left { content: element(source); width: 84%; }
  @bottom-right { content: counter(page) "  /  " counter(pages); width: 16%;
                  font: bold 9pt Arial, sans-serif; color: #10283F; }
}
body { margin: 0; color: #10283F; font: 10pt/1.35 Arial, sans-serif; overflow-wrap: anywhere; }
header { position: running(letterhead); border-bottom: 1.6pt solid #00796D; padding-bottom: 3mm; }
header div, .pair { display: flex; justify-content: space-between; align-items: baseline; }
header strong { font-size: 13pt; max-width: 82%; }
header b, .label { color: #00796D; font-size: 8.5pt; letter-spacing: 1.2pt; font-weight: bold; }
footer { position: running(source); color: #536879; font-size: 8pt; }
h1, h2 { font: bold 27pt/1.15 Georgia, 'Times New Roman', serif; margin: 0; }
h1 { max-width: 75%; }
.ref { margin-left: 4mm; font-weight: bold; color: #00796D; text-align: right; max-width: 43%; }
.meta { display: flex; margin: 8mm 0 11mm; gap: 5mm; }
.field { flex: 1; }
.field:last-child { max-width: 40mm; }
.label { margin-bottom: 1.6mm; font-size: 8pt; }
.caption { margin-bottom: 2.5mm; font-size: 9pt; color: #536879; }
.caption b { color: #10283F; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
thead { display: table-header-group; }
th,td { text-align: left; padding: 2.8mm 1.5mm; border-bottom: .55pt solid #CAD6DB; font-size: 9.5pt; }
th { background: #EAF2F2; font-size: 8.5pt; padding: 2.6mm 1.5mm; }
.receive td { height: 8mm; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
tr, tbody.last, .finish { break-inside: avoid; }
td.end { text-align: left; padding: 0; border: 0; }
.totals { width: 56%; margin: 4mm 0 0 auto; }
.amount { padding: 1.2mm 0; color: #536879; }
.amount:last-child { border-top: 1pt solid #00796D; margin-top: 1.8mm; padding-top: 2.6mm;
                      font-size: 12pt; font-weight: bold; color: #10283F; }
.amount span:last-child { text-align: right; margin-left: 3mm; }
h2 { font-size: 16pt; margin: 10mm 0 1.8mm; }
.prompt { color: #536879; font-size: 9pt; }
.rule { height: 10mm; border-bottom: .6pt solid #CAD6DB; }
.sign { display: flex; gap: 8mm; padding-top: 18mm; }
.sign div { flex: 1; padding-top: 2mm; border-top: .7pt solid #536879; color: #536879; font-size: 9pt; }
.sign div:last-child { flex: .58; }
"""


def pdf(data):
    from weasyprint import HTML

    form = _form(data)

    def cells(line, tag):
        return "".join(f'<{tag} class="{"num" if i in form["numeric"] else ""}">{escape(value)}</{tag}>'
                       for i, value in enumerate(line))

    def no_fetch(*args, **kwargs):
        raise ValueError("External print resources disabled")

    meta = "".join(f'<div class="field"><div class="label">{label.upper()}</div>{escape(value)}</div>'
                   for label, value in form["meta"])
    cols = "".join(f'<col style="width:{width}mm">' for width in form["widths"])
    rows = ["<tr>" + cells(line, "td") + "</tr>" for line in form["lines"]]
    totals = "".join(f'<div class="pair amount"><span>{escape(label)}</span><span>{value}</span></div>'
                     for label, value in form["totals"])
    rules = '<div class="rule"></div>' * (2 if form["order"] else 3)
    html = f"""<!doctype html><html><head><meta charset="utf-8"><title>{escape(form['title'])}</title>
    <style>{_CSS}</style></head><body>
    <header><div><strong>{escape(form['company'])}</strong><b>DRAFT</b></div></header>
    <footer>{escape(form['reference'])} &nbsp; / &nbsp; Source updated {escape(form['updated'])}</footer>
    <div class="pair"><h1>{form['title']}</h1><div class="ref">{escape(form['reference'])}</div></div>
    <div class="meta">{meta}</div>
    <div class="pair caption"><b>{form['count']}</b><span>{escape(form['caption'])}</span></div>
    <table class="{'purchase' if form['order'] else 'receive'}"><colgroup>{cols}</colgroup>
    <thead><tr>{cells(form['headers'], 'th')}</tr></thead>
    <tbody>{''.join(rows[:-2])}</tbody><tbody class="last">{''.join(rows[-2:])}
    <tr><td class="end" colspan="{len(form['headers'])}"><div class="finish">
    <div class="totals">{totals}</div>
    <h2>{form['heading']}</h2><div class="prompt">{form['instruction']}</div>{rules}
    <div class="sign"><div>{form['signer']}</div><div>Signature</div><div>Date</div></div>
    </div></td></tr></tbody></table></body></html>"""
    return HTML(string=html, url_fetcher=no_fetch).write_pdf()


def _xml(tag, **attrs):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    node = OxmlElement("w:" + tag)
    for key, value in attrs.items():
        node.set(qn("w:" + key), str(value))
    return node


def _line(paragraph, color=RULE, position="bottom", weight=5, space=4):
    borders = _xml("pBdr")
    borders.append(_xml(position, val="single", sz=weight, color=color, space=space))
    if color == RULE:
        # Adjacent paragraph borders collapse into one in Word and Writer.
        borders.append(_xml("between", val="single", sz=weight, color=color, space=space))
    paragraph._p.get_or_add_pPr().append(borders)


def _run(p, value, size=10, color=NAVY, bold=False, serif=False):
    from docx.shared import Pt, RGBColor

    run = p.add_run(value)
    run.font.name = "Georgia" if serif else "Arial"
    run.font.color.rgb = RGBColor.from_string(color)
    run.font.size = Pt(size)
    run.bold = bold
    return run


def _tabs(p, *positions):
    from docx.enum.text import WD_TAB_ALIGNMENT
    from docx.shared import Mm

    for pos in positions:
        alignment = WD_TAB_ALIGNMENT.RIGHT if pos < 0 else WD_TAB_ALIGNMENT.LEFT
        p.paragraph_format.tab_stops.add_tab_stop(Mm(abs(pos)), alignment)


def _paragraph(doc, before=0, after=0, keep=True):
    from docx.shared import Pt

    p = doc.add_paragraph()
    fmt = p.paragraph_format
    fmt.keep_with_next = keep
    fmt.keep_together = True
    fmt.space_before, fmt.space_after = Pt(before), Pt(after)
    return p


def _stationery(company, title, source):
    from docx import Document
    from docx.shared import Mm, Pt

    doc = Document()
    props = doc.core_properties
    props.author, props.title, props.comments = company, title, ""
    section = doc.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.top_margin, section.bottom_margin = Mm(30), Mm(24)
    section.left_margin = section.right_margin = Mm(19)
    section.header_distance, section.footer_distance = Mm(11), Mm(10)
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Arial", Pt(10)
    normal.paragraph_format.space_after = Pt(0)
    normal.paragraph_format.line_spacing = 1.12
    header = section.header.paragraphs[0]
    header.style = normal
    _tabs(header, -171)
    _run(header, company, 13 if len(company) < 50 else 10, bold=True)
    _run(header, "\tDRAFT", 9, TEAL, True)
    _line(header, TEAL, weight=12, space=7)
    footer = section.footer.paragraphs[0]
    footer.style = normal
    _tabs(footer, -171)
    _run(footer, source + "\t", 8, SLATE)
    for field in ("PAGE", "NUMPAGES"):
        if field == "NUMPAGES":
            _run(footer, " / ", 8, SLATE)
        footer._p.append(_xml("fldSimple", instr=field))
    return doc


def _save(doc):
    output = BytesIO()
    doc.save(output)
    return output.getvalue()


def _word_items(doc, form):
    from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Mm, Pt

    table = doc.add_table(rows=0, cols=len(form["widths"]))
    table.autofit = False
    for column, width in zip(table.columns, form["widths"]):
        column.width = Mm(width)
    borders = _xml("tblBorders")
    for side in ("insideH", "bottom"):
        borders.append(_xml(side, val="single", sz=5, color=RULE))
    props = table._tbl.tblPr
    props.append(borders)
    margins = _xml("tblCellMar")
    for side in ("left", "right"):
        margins.append(_xml(side, type="dxa", w=75))
    props.append(margins)
    for index, line in enumerate([form["headers"], *form["lines"]]):
        row = table.add_row()
        row.height = Mm(10 if form["order"] or not index else 13)
        row_props = row._tr.get_or_add_trPr()
        row_props.append(_xml("cantSplit"))
        if not index:
            row_props.append(_xml("tblHeader"))
        for n, (cell, value) in enumerate(zip(row.cells, line)):
            cell.width = Mm(form["widths"][n])
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            if not index:
                cell._tc.get_or_add_tcPr().append(_xml("shd", fill=WASH))
            p = cell.paragraphs[0]
            p.paragraph_format.keep_with_next = not index or index >= len(form["lines"]) - 1
            p.paragraph_format.space_before = p.paragraph_format.space_after = Pt(3)
            if n in form["numeric"]:
                p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            _run(p, value, 9.5 if index else 8.5, bold=not index)


def word(data):
    from docx.shared import Mm

    form = _form(data)
    doc = _stationery(form["company"], form["title"], form["reference"] + "   /   Source updated " + form["updated"])
    p = _paragraph(doc, after=17)
    _tabs(p, -171)
    _run(p, form["title"], 26, bold=True, serif=True)
    _run(p, "\t" + form["reference"], 10, TEAL, True)
    meta = form["meta"]
    if all(len(value) <= 28 for _, value in meta):
        for idx in (0, 1):
            p = _paragraph(doc, after=4 if not idx else 0)
            _tabs(p, 67, 132)
            _run(p, "\t".join(v[idx] if idx else v[idx].upper() for v in meta),
                 10 if idx else 8, NAVY if idx else TEAL, not idx)
    else:
        for label, value in meta:
            p = _paragraph(doc, after=4)
            p.paragraph_format.left_indent = Mm(31)
            p.paragraph_format.first_line_indent = Mm(-31)
            _tabs(p, 31)
            _run(p, label.upper() + "\t", 8, TEAL, True)
            _run(p, value)
    p = _paragraph(doc, before=22, after=6)
    _tabs(p, -171)
    _run(p, form["count"], 9, bold=True)
    _run(p, "\t" + form["caption"], 9, SLATE)
    _word_items(doc, form)
    for i, (label, value) in enumerate(form["totals"]):
        grand = i == len(form["totals"]) - 1
        p = _paragraph(doc, before=13 if not i or grand else 4)
        p.paragraph_format.left_indent = Mm(74)
        _tabs(p, -171)
        if grand:
            _line(p, TEAL, "top", 8, 6)
        _run(p, label + "\t" + value, 12 if grand else 9.5, NAVY if grand else SLATE, grand)
    _run(_paragraph(doc, before=24, after=4), form["heading"], 16, bold=True, serif=True)
    _run(_paragraph(doc), form["instruction"], 9, SLATE)
    for _ in range(2 if form["order"] else 3):
        p = _paragraph(doc, before=13)
        _run(p, " ")
        _line(p)
    p = _paragraph(doc, before=57, keep=False)
    _tabs(p, 69, 135)
    _line(p, SLATE, "top", space=6)
    _run(p, form["signer"] + "\tSignature\tDate", 9, SLATE)
    return _save(doc)
