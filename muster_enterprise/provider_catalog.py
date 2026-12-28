"""Read bounded model IDs from an administrator's saved Flow Provider. No registrations or model calls."""
import ipaddress
import json
import re
import socket
import time
from urllib.parse import urlsplit

import frappe
import urllib3

MAX_BYTES = 1024 * 1024
MAX_MODELS = 1000
PROVIDER = re.compile(r"[a-z0-9][a-z0-9_-]{0,139}")
MODEL = re.compile(r"~?[A-Za-z0-9][A-Za-z0-9_:.\-/]*")
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}")
APIS = {"chat_completions", "responses", "anthropic_messages", "gemini"}
UNAVAILABLE = "Couldn’t list models for this provider. Check the saved connection or register a model manually."


def provider_base(doc):
    """Resolve only saved Flow configuration and Flow's own known defaults, without a network call."""
    api, base = doc.api, (doc.base_url or "").rstrip("/")
    if not api:
        from flow_harness.model.discovery import MODEL_ENDPOINTS
        if doc.name not in MODEL_ENDPOINTS:
            raise ValueError
        api = {"openai":"responses", "anthropic": "anthropic_messages", "gemini": "gemini"}.get(doc.name, "chat_completions")
        base = base or MODEL_ENDPOINTS[doc.name]
    if api not in APIS or not base:
        raise ValueError
    base = base.removesuffix("/models")
    if api == "anthropic_messages" and not base.endswith("/v1"):
        base += "/v1"
    if api == "gemini" and not base.endswith(("/v1beta", "/v1")):
        base += "/v1beta"
    return api, base


def _public(ip):
    # Reject transitional/tunnel addresses even on Python versions which classify them as global.
    return (ip.is_global and not (ip.is_multicast or ip.is_reserved or ip.is_loopback or ip.is_link_local)
            and (ip.version == 4 or (not ip.ipv4_mapped and not ip.sixtofour and not ip.teredo
                 and ip not in ipaddress.ip_network("64:ff9b::/96") and not ip.is_site_local)))


def destination(url):
    """Resolve once. Connect to the returned numeric address with the original TLS and Host names."""
    if not isinstance(url, str) or len(url) > 2048 or not re.fullmatch(r"https://[a-zA-Z0-9.:_~/\-]+", url):
        raise ValueError
    parsed = urlsplit(url)
    host, port = parsed.hostname, parsed.port or 443
    if (not host or len(host) > 253 or not HOST.fullmatch(host)
            or host.endswith((".local", ".localhost", ".internal", ".lan", ".home"))
            or parsed.netloc.lower() not in (host, f"{host}:{port}")
            or "//" in parsed.path or any(part in (".", "..") for part in parsed.path.split("/"))):
        raise ValueError
    answers = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not 1 <= len(answers) <= 64:
        raise ValueError
    addresses = [ipaddress.ip_address(address[0]) for _, _, _, _, address in answers]
    if not all(_public(ip) for ip in addresses):
        raise ValueError
    return host, port, str(addresses[0]), parsed.path or "/"


def request_json(endpoint, method, headers, body=None, *, timeout=8):
    """Use only the pinned destination from destination(). Never follow redirects or retry a POST."""
    host, port, address, path = endpoint
    if method not in ("GET", "POST") or not 4 <= timeout <= 30:
        raise ValueError
    headers = {**headers, "Host": host if port == 443 else f"{host}:{port}", "Accept":"application/json",
               "Accept-Encoding":"identity"}
    pool = urllib3.HTTPSConnectionPool(address, port=port, server_hostname=host, assert_hostname=host,
                                      cert_reqs="CERT_REQUIRED", retries=False,
                                      timeout=urllib3.Timeout(connect=3, read=timeout-3, total=timeout))
    deadline = time.monotonic()+timeout
    try:
        response = pool.urlopen(method, path, headers=headers, body=body, redirect=False, retries=False,
                                preload_content=False, decode_content=False)
        try:
            if response.status != 200 or response.headers.get("Content-Encoding","identity").lower() != "identity":
                raise ValueError
            data = bytearray()
            while True:
                chunk = response.read1(65536, decode_content=False)
                if time.monotonic() > deadline or len(data)+len(chunk) > MAX_BYTES:
                    raise ValueError
                if not chunk:
                    break
                data.extend(chunk)
        finally:
            response.close()
    finally:
        pool.close()

    result = json.loads(data.decode("utf-8"))
    if not isinstance(result,dict):
        raise ValueError
    return result


def _fetch(doc):
    api, base = provider_base(doc)
    host, port, address, path = destination(base + "/models")
    key = doc.get_password("api_key", raise_exception=False) or ""
    if (not key and (not doc.api or api in ("anthropic_messages", "gemini"))) or (
            key and not re.fullmatch(r"[!-~]{1,4096}", key)):
        raise ValueError
    headers = {}
    if api == "anthropic_messages":
        headers.update({"x-api-key":key,"anthropic-version":"2023-06-01"})
        path += "?limit=1000"
    elif api == "gemini":
        headers["x-goog-api-key"] = key
        path += "?pageSize=1000"
    elif key:
        headers["Authorization"] = "Bearer " + key

    result = request_json((host,port,address,path),"GET",headers)
    if not isinstance(result,dict) or result.get("has_more") or result.get("nextPageToken") or result.get("error"):
        raise ValueError
    records = result.get("models" if api == "gemini" else "data")
    if not isinstance(records,list) or len(records) > MAX_MODELS:
        raise ValueError
    ids = set()
    for item in records:
        if not isinstance(item,dict):
            continue
        model = item.get("id")
        if api == "gemini":
            methods = item.get("supportedGenerationMethods")
            if methods is not None and (not isinstance(methods,list) or "generateContent" not in methods):
                continue
            model = item.get("name")
            if isinstance(model,str):
                model = model.removeprefix("models/")
        if (not isinstance(model,str) or len(doc.name)+1+len(model)>140 or not MODEL.fullmatch(model)
                or any(part in ("", ".", "..") for part in model.split("/")) or (key and key in model)):
            continue
        ids.add(model)
    return sorted(ids)


@frappe.whitelist(methods=["POST"])
def discover(provider: str):
    """Desk only. Return upstream IDs and links to already readable registrations."""
    frappe.only_for("System Manager")
    if not isinstance(provider,str) or not PROVIDER.fullmatch(provider):
        frappe.throw("Choose a saved Flow Provider.",frappe.PermissionError)
    try:
        doc = frappe.get_doc("Flow Provider",provider)
    except frappe.DoesNotExistError:
        doc = None
    if (not doc or doc.name != provider or not doc.has_permission("read")
            or not doc.has_permission("write") or not doc.enabled):
        frappe.throw("Choose an enabled Flow Provider you can manage.",frappe.PermissionError)
    try:
        ids = _fetch(doc)
    except Exception:
        # Do not expose upstream response text, headers, URLs or exception chains.
        ids = None
    if ids is None:
        frappe.throw(UNAVAILABLE)
    prefix = provider + "/"
    registered = {}
    if ids and frappe.has_permission("Flow Model","read"):
        rows = frappe.get_list("Flow Model",filters={"provider":provider,"model_id":["in",[prefix+i for i in ids]]},
                               fields=["name","model_id"],order_by="name asc",limit_page_length=MAX_MODELS)
        for row in rows:
            name = row.get("name")
            if isinstance(name,str) and 0 < len(name) <= 140 and name.isprintable() and not set("<>").intersection(name):
                registered.setdefault(row["model_id"],name)
    return {"provider":provider,"models":[{"id":i,"registered":registered.get(prefix+i,"")} for i in ids]}
