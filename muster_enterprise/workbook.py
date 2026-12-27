"""Native purchasing and receiving workbooks from an already authorised ERP snapshot."""

import re
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from io import BytesIO
from math import ceil

import xlsxwriter

NAVY, TEAL, SLATE = "#10283F", "#00796D", "#536879"
MINT, PALE, WHITE = "#E4F4F0", "#F2F6F9", "#FFFFFF"
MONEY = '#,##0.00######;[Red](#,##0.00######);0.00'
QTY = '#,##0.000;[Red](#,##0.000);0.000'
CENT = Decimal("0.01")
TITLES = {"order": "Purchase order", "handover": "Delivery handover", "site": "Site materials schedule"}


def _amount(quantity, rate):
    return (quantity * rate).quantize(CENT, rounding=ROUND_HALF_UP)


def _edits(data, edits):
    if edits is None:
        return {}
    if not isinstance(edits, dict) or (edits and data["kind"] != "order"):
        raise ValueError("Only purchase order quantities can be revised.")
    result = {}
    for key, value in edits.items():
        if (not isinstance(key, str) or not re.fullmatch(r"[1-9][0-9]{0,3}", key)
                or not 5 <= int(key) < 5 + len(data["values"])
                or not re.fullmatch(r"[0-9]{1,9}(?:\.[0-9]{1,3})?", str(value)) or Decimal(str(value)) <= 0):
            raise ValueError("Check the row and quantity.")
        result[int(key)] = Decimal(str(value))
    return result


def _styles(book):
    def style(**kwargs):
        return book.add_format(dict({"font_name": "Calibri", "font_size": 10,
                                     "font_color": NAVY, "valign": "vcenter"}, **kwargs))

    styles = dict(
        title=style(font_size=18, bold=True, indent=1, font_color=WHITE, bg_color=NAVY),
        reference=style(bold=True, indent=1, align="right", font_color=WHITE, bg_color=NAVY, text_wrap=True),
        meta=style(font_color=SLATE, indent=1, text_wrap=True, bg_color=PALE),
        tip=style(font_color=SLATE, indent=1, text_wrap=True),
        header=style(font_color=WHITE, bold=True, bg_color=TEAL, text_wrap=True, align="center",
                     right=1, right_color=WHITE, indent=0),
        input=style(num_format=QTY, font_color="#1052A3", bg_color="#FFF2CC", bottom=1, bottom_color=WHITE, align="right",
                    locked=False, indent=1),
        entry=style(font_color="#1052A3", bg_color="#FFF2CC", bottom=1, bottom_color=WHITE, right=1, right_color=WHITE, locked=False, indent=1, text_wrap=True),
        warning=style(bg_color="#FFE9D6", font_color="#91420A", bold=True, align="right",
                      num_format=QTY, indent=1),
        highlight=book.add_format({"bg_color": MINT, "font_color": TEAL, "bold": True}),
        attention=book.add_format({"bg_color": "#FFE9D6", "font_color": "#91420A", "bold": True}),
    )
    for parity, color in enumerate([WHITE, PALE]):
        for key, fmt in (("text", None), ("qty", QTY), ("money", MONEY), ("date", "dd mmm yyyy"),
                         ("value", MONEY), ("balance", QTY), ("status", None)):
            calc = key in ("value", "balance", "status")
            styles[key, parity] = style(bg_color=color, font_color=TEAL if calc else NAVY, bold=calc,
                                        align="right" if fmt else "left", indent=1,
                                        text_wrap=not fmt, num_format=fmt or "General")
    for total, color in enumerate([PALE, NAVY]):
        for key, fmt in (("label", None), ("summary", MONEY), ("count", "#,##0")):
            styles[key, total] = style(font_color=WHITE if total else NAVY, bold=True, bg_color=color,
                                        align="right" if fmt else "left", indent=1, num_format=fmt or "General")
    return styles


def _band(tab, row, start, end, text, fmt):
    tab.merge_range(row, start, row, end, "", fmt)
    tab.write_string(row, start, text, fmt)


def _layout(tab, data, styles, title, headers, widths, tip, last, primary):
    end = 4 + len(data["values"])
    for i, width in enumerate(widths):
        tab.set_column(i, i, width)
    tab.hide_gridlines(2)
    tab.set_tab_color(NAVY if primary else TEAL)
    tab.freeze_panes(4, 1)
    tab.set_landscape()
    tab.set_paper(9)
    tab.set_margins(0.35, 0.35, 0.38, 0.55)
    tab.set_footer("&L&8ERPNext     /     DRAFT&C&A&R&P  /  &N", {"margin": 0.22})
    tab.fit_to_pages(1, 0)
    tab.repeat_rows(0, 3)
    tab.print_area(0, 0, last - 1, 7)
    tab.autofilter(3, 0, end - 1, 7)
    # Keep hand-entered counts and review notes paired with source rows.
    tab.protect("", {"autofilter": True, "select_locked_cells": True, "select_unlocked_cells": True})
    order = data.get("order") or data.get("source_id", "")
    ref = "    ".join(filter(None, ["DRAFT", order, data.get("order_status") if (data.get("order_status") or "").lower()!="draft" else ""]))
    def metadata(*fields):
        return "     ".join(f"{label}  {data[key]}" for key, label in fields if data.get(key))

    left = metadata(("company", "Buyer"), ("supplier", "Supplier"))
    right = metadata(("project", "Project"), ("transaction_date", "Ordered"))
    _band(tab, 0, 0, 3, title, styles["title"])
    _band(tab, 0, 4, 7, ref, styles["reference"])
    _band(tab, 1, 0, 3, left, styles["meta"])
    _band(tab, 1, 4, 7, right, styles["meta"])
    _band(tab, 2, 0, 4, tip, styles["tip"])
    _band(tab, 2, 5, 7, "ERPNext updated  " + data["updated"][:19], styles["tip"])
    tab.set_row(0, max(42, 16 * ceil(len(ref) / 48)))
    tab.set_row(1, max(27, 17 * ceil(max(len(left), len(right)) / 46)))
    tab.set_row(2, 32)
    tab.set_row(3, 34)
    for col, label in enumerate(headers):
        tab.write_string(3, col, label, styles["header"])


def _validate(tab, cell, number, optional=False):
    check = f"AND(COUNT({cell})=1,{cell}{'>=' if optional else '>'}0,{cell}<1000000000,ROUND({cell},3)={cell})"
    col = 4 if optional else 1
    tab.data_validation(number - 1, col, number - 1, col,
                        {"validate": "custom", "value": "=" + check, "ignore_blank": optional,
                         "error_title": "Check quantity", "error_message":
                         "Use up to 9 whole digits and 3 decimal places. " +
                         ("Zero is allowed." if optional else "Enter a positive quantity.")})
    return check


def _height(line, widths):
    return max(29, 16 * max(ceil(len(str(v)) / max(1, widths[i] - 6)) for i, v in enumerate(line)) + 8)


def _order(draft, review, data, s, edits):
    lines = data["values"]
    currency = data.get("currency") or data["columns"][3].partition("(")[2].rstrip(")")
    size = len(lines)
    end = size + 4
    widths = (34, 17, 12, 17, 19, 16, 20, 19)
    _layout(draft, data, s, TITLES["order"], [*data["columns"], "ERP qty", f"Revised ({currency})",
            f"Change ({currency})"], widths, "What-if only. Edit yellow quantities. ERPNext keeps the original order.",
            end + 5, True)
    _layout(review, data, s, "Purchase review", ["Item", "ERP qty", "Draft qty", "Unit", f"Change ({currency})",
            "Decision", "Reviewer", "Review notes"], (31, 15, 15, 11, 18, 19, 18, 27),
            "Record a decision and reviewer for each item. Review entries stay in this workbook.", end + 3, False)
    review.data_validation(4, 5, end - 1, 5, {"validate": "list", "source": ["Accept", "Revise", "Hold"]})
    source = revised = Decimal(0)
    adjusted = 0
    for n, line in enumerate(lines, 5):
        name, qty, unit, rate, amount = line
        original, rate, amount = map(Decimal, (qty, rate, amount))
        proposed = edits.get(n, original)
        match = _amount(original, rate) == amount
        if not match and n in edits:
            raise ValueError(f"Row {n} has an ERP adjustment. Keep its source quantity.")
        adjusted += not match
        estimate = _amount(proposed, rate) if match else amount
        source += amount
        revised += estimate
        i, p = n - 1, n % 2
        draft.set_row(i, _height(line, widths))
        draft.write_string(i, 0, name, s["text", p])
        draft.write_number(i, 1, float(proposed), s["input" if match else "warning"])
        draft.write_string(i, 2, unit, s["text", p])
        draft.write_number(i, 3, float(rate), s["money", p])
        draft.write_number(i, 5, float(original), s["qty", p])
        if match:
            draft.write_formula(i, 4, f"=ROUND(F{n}*D{n},2)", s["money", p], float(amount))
            check = _validate(draft, f"B{n}", n)
            formula = f'=IF(B{n}=F{n},E{n},IF({check},ROUND(B{n}*D{n},2),"Check qty"))'
        else:
            draft.write_number(i, 4, float(amount), s["money", p])
            formula = f"=E{n}"
        draft.write_formula(i, 6, formula, s["value", p], float(estimate))
        draft.write_formula(i, 7, f'=IF(COUNT(G{n}),G{n}-E{n},"Check qty")', s["money", p], float(estimate - amount))
        review.set_row(i, max(38, _height([name], [31])))
        for col, (key, value, fmt) in enumerate([("A", name, "text"), ("F", float(original), "qty"),
                ("B", float(proposed), "qty"), ("C", unit, "text"), ("H", float(estimate - amount), "value")]):
            review.write_formula(i, col, f"=Draft!{key}{n}", s[fmt, p], value)
        for col in (5, 6, 7):
            review.write_blank(i, col, None, s["entry"])
    draft.conditional_format(f"H5:H{end}", {"type": "cell", "criteria": "!=", "value": 0, "format": s["highlight"]})
    charges = Decimal(data["grand_total"]) - source
    for offset, label in enumerate(("Item subtotal", "Other charges and adjustments", f"Grand total ({currency})")):
        i, total = end + offset, int(offset == 2)
        draft.set_row(i, 29 if total else 22)
        _band(draft, i, 0, 3, label, s["label", total])
        draft.write_blank(i, 5, None, s["label", total])
        if offset == 1:
            draft.write_number(i, 4, float(charges), s["summary", total])
            draft.write_formula(i, 6, f"=E{i+1}", s["summary", total], float(charges))
            draft.write_formula(i, 7, f"=G{i+1}-E{i+1}", s["summary", total], 0)
            continue
        start, stop = (5, end) if not total else (end + 1, end + 2)
        draft.write_formula(i, 4, f"=SUM(E{start}:E{stop})", s["summary", total], float(source + total * charges))
        valid = f"COUNT(G5:G{end})={size}" if not total else f"COUNT(G{start}:G{stop})=2"
        draft.write_formula(i, 6, f'=IF({valid},SUM(G{start}:G{stop}),"Check qty")', s["summary", total],
                            float(revised + total * charges))
        draft.write_formula(i, 7, f'=IF(COUNT(G{i+1}),G{i+1}-E{i+1},"Check qty")', s["summary", total],
                            float(revised - source))
    _band(draft, end + 3, 0, 7, "Revised totals hold other charges fixed. Recalculate taxes and discounts in ERPNext before approval.", s["tip"])
    _band(draft, end + 4, 0, 7, "Amber quantities are locked where the ERP amount differs from quantity × rate." if adjusted
          else "Use the Review tab to record decisions and follow-up.", s["tip"])
    draft.set_row(end + 3, 24)
    draft.set_row(end + 4, 21)
    _counts(review, end, s, [("Awaiting decision", f'=COUNTBLANK(F5:F{end})', size),
        ("On hold or needs revision", f'=COUNTIF(F5:F{end},"Hold")+COUNTIF(F5:F{end},"Revise")', 0),
        ("Decisions without reviewer", f'=COUNTIFS(F5:F{end},"<>",G5:G{end},"")', 0)])


def _counts(tab, end, s, metrics):
    for offset, (label, formula, count) in enumerate(metrics):
        i = end + offset
        tab.set_row(i, 23)
        _band(tab, i, 0, 6, label, s["label", 0])
        tab.write_formula(i, 7, formula, s["count", 0], count)


def _materials(draft, receiving, data, s):
    lines = data["values"]
    end = 4 + len(lines)
    handover = data["kind"] == "handover"
    widths = (32, 16, 12, 18, 22, 17, 19, 22)
    _layout(draft, data, s, TITLES[data["kind"]], [*data["columns"], "Open qty" if handover else "Planned date",
            "Owner", "Follow-up"], widths, "Yellow fields are for local planning. Record actual receipts in ERPNext.", end + 2, True)
    _layout(receiving, data, s, "Receiving check", ["Item", "Ordered", "Unit", "Prior receipts" if handover else "Warehouse",
            "This delivery" if handover else "Total on site", "Balance", "Result", "Condition and notes"],
            (31, 16, 12, 21, 17, 17, 18, 25), "Enter counted quantities in yellow. A blank means the count is still pending.", end + 3, False)
    if not handover:
        draft.data_validation(4, 5, end - 1, 5, {"validate": "date", "criteria": "between",
                              "minimum": date(1900, 1, 1), "maximum": date(9999, 12, 31)})
    for n, line in enumerate(lines, 5):
        name, qty, unit, due, last = line
        i, p = n - 1, n % 2
        draft.set_row(i, max(38, _height(line, widths)))
        draft.write_string(i, 0, name, s["text", p])
        draft.write_number(i, 1, float(qty), s["qty", p])
        draft.write_string(i, 2, unit, s["text", p])
        if due:
            draft.write_datetime(i, 3, date.fromisoformat(due), s["date", p])
        withheld = handover and last in (None, "")
        if withheld:
            draft.write_string(i, 5, "Unavailable", s["text", p])
        elif handover:
            draft.write_number(i, 4, float(last), s["qty", p])
            draft.write_formula(i, 5, f"=B{n}-E{n}", s["balance", p], float(Decimal(qty) - Decimal(last)))
        else:
            draft.write_string(i, 4, last, s["text", p])
            draft.write_blank(i, 5, None, s["date_input"])
        draft.write_blank(i, 6, None, s["entry"])
        draft.write_blank(i, 7, None, s["entry"])
        receiving.set_row(i, max(38, _height([name, qty, unit, last], [31, 16, 12, 21])))
        for col, (key, value, fmt) in enumerate([("A", name, "text"), ("B", float(qty), "qty"),
                ("C", unit, "text"), ("E", float(last) if handover and not withheld else last, "qty" if handover else "text")]):
            if value not in (None, ""):
                receiving.write_formula(i, col, f"=Draft!{key}{n}", s[fmt, p], value)
        receiving.write_blank(i, 4, None, s["input"])
        valid = _validate(receiving, f"E{n}", n, optional=True)
        start = f"B{n}-D{n}" if handover else f"B{n}"
        balance = '"Check ERP"' if withheld else f'IF({valid},{start}-E{n},"Check qty")'
        receiving.write_formula(i, 5, f'=IF(E{n}="","",{balance})', s["balance", p], "")
        receiving.write_formula(i, 6, f'=IF(E{n}="","Pending",IF(COUNT(F{n})=0,F{n},IF(F{n}=0,"Matched",IF(F{n}>0,"Short","Over"))))',
                                s["status", p], "Pending")
        receiving.write_blank(i, 7, None, s["entry"])
    _counts(draft, end, s, [("Material lines", f"=COUNTA(A5:A{end})", len(lines)),
        ("Without an owner", f"=COUNTBLANK(G5:G{end})", len(lines))])
    _counts(receiving, end, s, [("Awaiting count", f'=COUNTIF(G5:G{end},"Pending")', len(lines)),
        ("Matched lines", f'=COUNTIF(G5:G{end},"Matched")', 0),
        ("Count discrepancies", f'=ROWS(G5:G{end})-H{end+1}-H{end+2}', 0)])
    receiving.conditional_format(f"G5:G{end}", {"type": "formula", "criteria": '=OR(G5="Short",G5="Over",G5="Check qty",G5="Check ERP")',
                                             "format": s["attention"]})


def sheet(data, edits=None):
    """Return an editable XLSX without modifying the snapshot or posting any ERP transaction."""
    changes = _edits(data, edits)
    output = BytesIO()
    with xlsxwriter.Workbook(output, {"in_memory": True, "strings_to_formulas": False, "strings_to_urls": False}) as book:
        styles = _styles(book)
        styles["date_input"] = book.add_format({"font_name": "Calibri", "font_size": 10,
            "font_color": "#1052A3", "bg_color": "#FFF2CC", "bottom": 1, "bottom_color": WHITE, "right": 1, "right_color": WHITE, "align": "right", "indent": 1,
            "valign": "vcenter", "locked": False, "num_format": "dd mmm yyyy"})
        draft = book.add_worksheet("Draft")
        if data["kind"] == "order":
            _order(draft, book.add_worksheet("Review"), data, styles, changes)
        else:
            _materials(draft, book.add_worksheet("Receiving"), data, styles)
    return output.getvalue()
