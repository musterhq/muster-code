"""Transient, employee-selected context. Never treat a file as an ERP instruction."""
import base64
import binascii
import json
import re
import subprocess
import sys
from pathlib import Path
import frappe
from muster_enterprise import evidence

MODES = ("read-only", "workspace", "auto", "full")
LIMIT = 5 * 1024 * 1024


def deny():
    frappe.throw("Check your file or access and try again.", frappe.PermissionError)


def mode(ceiling, choice):
    if ceiling not in MODES:
        ceiling = "workspace"
    if not choice:
        return "read-only" if ceiling == "read-only" else "workspace"
    if choice not in MODES or MODES.index(choice)>MODES.index(ceiling):
        deny()
    return choice


def read(payload):
    if not isinstance(payload,str) or len(payload)>7_100_000:
        deny()
    try:
        items = json.loads(payload)
    except ValueError:
        deny()
    if not isinstance(items,list) or not 1<=len(items)<=5:
        deny()
    names, parts, size = [], [], 0
    for item in items:
        if not isinstance(item,dict) or set(item)!={"name","data"}:
            deny()
        name = item["name"]
        if (not isinstance(name,str) or not name or len(name)>160 or name.startswith(".")
                or re.search(r"[\\/\x00-\x1f]",name) or name!=evidence.text(name) or name in names):
            deny()
        try:
            raw = base64.b64decode(item["data"],validate=True)
            size += len(raw)
            if not raw or size>LIMIT:
                deny()
            ext=Path(name).suffix.lower()
            if ext in (".csv",".txt",".md",".tsv"):
                content=raw.decode("utf-8-sig")
                if "\x00" in content:
                    deny()
            elif ext in (".jpg",".jpeg",".png",".webp",".pdf",".docx",".xlsx",".pptx"):
                result=subprocess.run([sys.executable,"-I",str(Path(__file__).with_name("extract.py")),ext],
                    input=raw,timeout=15,capture_output=True,env={"PATH":"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"})
                if result.returncode:
                    deny()
                content=result.stdout.decode()
            else:
                deny()
        except (TypeError,ValueError,binascii.Error,OSError,subprocess.TimeoutExpired):
            deny()
        if not content.strip():
            deny()
        names.append(name)
        parts.append(evidence.reference(name,content[:max(400,3000//len(items))]))
    return names,"\n".join(parts)
