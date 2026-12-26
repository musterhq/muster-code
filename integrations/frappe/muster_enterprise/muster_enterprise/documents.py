"""Regenerate draft files from a live permission-filtered purchase order."""

import base64
import hashlib
import json
import re
from decimal import Decimal, InvalidOperation

import frappe
from cryptography.fernet import Fernet, InvalidToken
from frappe.utils.password import get_encryption_key

from muster_enterprise import api, office, print_pack, workbook

_pdf = print_pack.pdf
_word = print_pack.word
_sheet = workbook.sheet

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
                order=doc.name, company=_text(doc.get("company")), project=_text(doc.get("project")),
                transaction_date=_text(doc.get("transaction_date")), currency=_text(doc.get("currency")),
                order_status=_text(doc.get("status")), source_id=doc.name, source_type="Purchase Order", supplier=_text(doc.get("supplier")),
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


def document(workspace, document, format="preview", edits=""):
    _require(format in ("preview","pdf","docx","xlsx","pptx","slides","word_preview"))
    site, data = _open(workspace, document)
    if format == "preview":
        data["grand_total"] = str(data.get("grand_total") or "")
        return dict(site_id=site.site_id, rows=[dict(data, columns=json.dumps(data["columns"], ensure_ascii=False),
                                                    values=json.dumps(data["values"], ensure_ascii=False))])
    if edits:
        _require(format=="xlsx" and isinstance(edits,str) and len(edits)<50000)
        changes=json.loads(edits)
        _require(isinstance(changes,dict))
        binary=_sheet(data,changes)
    elif format in ("word_preview","slides"):
        binary = office.pdf_preview(_word(data),"docx") if format=="word_preview" else office.pdf_preview(office.slides(data),"pptx")
        format="pdf"
    else:
        binary = {"pdf": _pdf, "docx": _word, "xlsx": _sheet, "pptx":office.slides}[format](data)
    _require(len(binary) <= 9 * 1024 * 1024)
    # Rendering may take seconds. Discard the read snapshot before release.
    frappe.db.rollback()
    _open(workspace, document)
    filename = f"draft-{data['kind']}-{_digest(data)[:10]}.{format}"
    return dict(site_id=site.site_id, rows=[dict(data=base64.b64encode(binary).decode(), filename=filename)])
