"""Calibrated plan sketches. Only saved points and calibration persist in the tenant."""
import base64
import hashlib
import json
import math

import frappe
from muster_enterprise import api, policy, records


def _check(test):
    if not test:
        api.deny()


def _number(v, limit):
    return type(v) in (int, float) and 0 < v <= limit and math.isfinite(v)


def validate(plan):
    _check(isinstance(plan, dict) and set(plan) == {"page","width","height","scale","metres","parts"})
    _check(type(plan["page"]) is int and 1 <= plan["page"] <= 5000)
    w,h=plan["width"],plan["height"]
    _check(_number(w, 50000) and _number(h,50000) and _number(plan["metres"],100000))
    def points(items, low, high):
        _check(isinstance(items,list) and low<=len(items)<=high)
        for point in items:
            _check(isinstance(point,list) and len(point)==2 and all(type(n) in (float,int) for n in point)
                   and 0<=point[0]<=w and 0<=point[1]<=h)
    points(plan["scale"],2,2)
    _check(math.dist(*plan["scale"])>=1)
    _check(isinstance(plan["parts"],list) and 1<=len(plan["parts"])<=80)
    for part in plan["parts"]:
        _check(isinstance(part,dict) and set(part)=={"points","height","label"}
               and _number(part["height"],10000) and isinstance(part["label"],str)
               and 0<len(part["label"].strip())<=80)
        p=part["points"]
        points(p,3,256)
        _check(abs(sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(p,p[1:]+p[:1])))>1)


# PDF plans are traced in 3D. DXF and DWG drawings open in the desktop's CAD pane, which parses DXF itself and converts
# DWG with the operator's local converter. Only PDFs carry saved geometry.
PLAN = ".pdf"
CAD = (".dxf", ".dwg")


def _extension(f):
    name = (f.file_name or "").lower()
    return next((ext for ext in (PLAN, *CAD) if name.endswith(ext)), "")


def eligible(f,doctype,record):
    return bool(f.attached_to_doctype==doctype and f.attached_to_name==record and not f.is_folder
                and not f.is_remote_file and _extension(f)
                and 0 < (f.file_size or 0) <= 9*1024*1024 and f.is_downloadable())


def _readable(data, extension):
    if not isinstance(data, bytes) or not 0 < len(data) <= 9*1024*1024:
        return False
    if extension == PLAN:
        return data.startswith(b"%PDF-")
    if extension == ".dwg":
        return data[:4] == b"AC10"
    # An ASCII DXF starts with a group code line; binary DXF and other files are refused.
    return not data.startswith(b"AutoCAD Binary DXF") and data.lstrip()[:1].isdigit()


def _context(workspace, doctype, record):
    site,user,row = api.access(workspace,"Drawings")
    _check(row.allow_drawings and doctype in records.KINDS)
    records.get(row,doctype,record)
    return site,user


def files(workspace,doctype,record):
    site,_=_context(workspace,doctype,record)
    names=frappe.get_all("File",filters={"attached_to_doctype":doctype,"attached_to_name":record,"is_folder":0},
                          or_filters=[["file_name","like","%"+ext] for ext in (PLAN,*CAD)],
                          order_by="modified desc",pluck="name",limit_page_length=40)
    items=[]
    for name in names:
        f=frappe.get_doc("File",name)
        if eligible(f,doctype,record):
            items.append(dict(id=name,title=f.file_name,updated=str(f.modified),size=str(f.file_size)))
    return dict(site_id=site.site_id,rows=items)


def read(workspace,doctype,record,attachment,page,geometry=None):
    site,user=_context(workspace,doctype,record)
    _check(isinstance(attachment,str) and 1<=len(attachment)<=140 and str(page).isdigit() and 1<=int(page)<=5000)
    f=frappe.get_doc("File",attachment)
    _check(eligible(f,doctype,record))
    extension=_extension(f)
    data=f.get_content()
    _check(_readable(data,extension))
    version=hashlib.sha256(data).hexdigest()
    if extension in CAD:
        # A CAD drawing is read only: no page, no saved geometry.
        _check(geometry is None and int(page)==1)
        return dict(site_id=site.site_id,rows=[dict(id=f.name,title=f.file_name,version=version,
            data=base64.b64encode(data).decode(),geometry="")])
    unique=policy.request_key(site.site_id,user,workspace,"Drawing",[doctype,record,attachment,version,int(page)])
    filters={"plan_key":unique,"owner":user,"workspace":workspace}
    current=frappe.db.get_value("Muster Plan",filters,["name","geometry"],as_dict=True,
                                for_update=geometry is not None)
    if geometry is not None:
        _check(isinstance(geometry,str) and len(geometry)<=200000)
        model=json.loads(geometry)
        _check(model.get("version")==version)
        model.pop("version")
        _check(model.get("page")==int(page))
        validate(model)
        geometry=json.dumps(model,separators=(",",":"))
        if current:
            frappe.db.set_value("Muster Plan",current.name,"geometry",geometry)
        else:
            frappe.get_doc(dict(doctype="Muster Plan",plan_key=unique,workspace=workspace,attachment=attachment,
                                page_number=int(page),geometry=geometry)).insert(ignore_permissions=True)
    return dict(site_id=site.site_id,rows=[dict(id=f.name,title=f.file_name,version=version,
        data=base64.b64encode(data).decode() if geometry is None else "",
        geometry=geometry or (current.geometry if current else ""))])
