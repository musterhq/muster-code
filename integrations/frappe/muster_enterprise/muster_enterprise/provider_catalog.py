"""Read bounded model IDs from an administrator's saved Flow Provider. No registrations or model calls."""
import ipaddress
import json
import re
import socket
import ssl
import time
import zlib
from urllib.parse import urlsplit

import frappe
import urllib3

MAX_BYTES = 1024 * 1024
MAX_MODELS = 10000
PROVIDER = re.compile(r"[a-z0-9][a-z0-9_-]{0,139}")
MODEL = re.compile(r"~?[A-Za-z0-9][A-Za-z0-9_:.\-/]*")
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}")
APIS = {"chat_completions", "responses", "anthropic_messages", "gemini"}


class _Failure(ValueError):
    """Internal, fixed diagnostic. Never put provider text, hostnames or credentials here."""
    def __init__(self, stage):
        super().__init__(stage)
        self.stage = stage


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


def _destinations(url):
    """Validate the entire DNS response before releasing any address or reading credentials."""
    if not isinstance(url, str) or len(url) > 2048 or not re.fullmatch(r"https://[a-zA-Z0-9.:_~/\-]+", url):
        raise ValueError
    parsed = urlsplit(url)
    host, port = parsed.hostname, parsed.port or 443
    if (not host or len(host) > 253 or not HOST.fullmatch(host)
            or host.endswith((".local", ".localhost", ".internal", ".lan", ".home"))
            or parsed.netloc.lower() not in (host, f"{host}:{port}")
            or "//" in parsed.path or any(part in (".", "..") for part in parsed.path.split("/"))):
        raise ValueError
    try:
        answers = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        raise _Failure("DNS lookup failed") from None
    if not 1 <= len(answers) <= 64:
        raise _Failure("DNS returned no usable addresses")
    addresses = [ipaddress.ip_address(address[0]) for _, _, _, _, address in answers]
    if not all(_public(ip) for ip in addresses):
        raise ValueError
    # Some hosts advertise IPv6 but have no working outbound IPv6 route. Prefer IPv4
    # and keep a candidate of the other family before further same-family addresses.
    ordered = sorted(dict.fromkeys(addresses), key=lambda ip: ip.version)
    alternate = next((ip for ip in ordered if ip.version != ordered[0].version), None)
    if alternate:
        ordered.remove(alternate)
        ordered.insert(1, alternate)
    return [(host, port, str(ip), parsed.path or "/") for ip in ordered[:3]]


def destination(url):
    """Model requests always use exactly one pinned address."""
    return _destinations(url)[0]


def _read_json(response, deadline):
    if response.status != 200:
        status = response.status
        if type(status) is int and 100 <= status <= 599:
            raise _Failure(f"HTTP {status}")
        raise _Failure("invalid HTTP status")
    encoding = response.headers.get("Content-Encoding", "identity").strip().lower()
    if encoding not in ("identity", "gzip", "deflate"):
        raise _Failure("unsupported response encoding")
    # urllib3 <2.2 lacks read1. Its underlying HTTPResponse still exposes a bounded
    # single read, but the wrapper no longer tracks short bodies in that case.
    read = getattr(response, "read1", None)
    if not callable(read):
        read = getattr(getattr(response, "_fp", None), "read1", None)
    if not callable(read):
        read = response.read
    expected = response.headers.get("Content-Length")
    if expected is not None:
        if not re.fullmatch(r"[0-9]{1,12}", expected) or int(expected) > MAX_BYTES:
            raise _Failure("response size limit")
        expected = int(expected)
    data = bytearray()
    while True:
        chunk = read(65536)
        if time.monotonic() > deadline:
            raise _Failure("response timeout")
        if len(data) + len(chunk) > MAX_BYTES:
            raise _Failure("response size limit")
        if not chunk:
            break
        data.extend(chunk)
    if expected is not None and len(data) != expected:
        raise _Failure("incomplete HTTP response")
    if encoding != "identity":
        decoder = zlib.decompressobj(zlib.MAX_WBITS + (16 if encoding == "gzip" else 0))
        try:
            data = decoder.decompress(data, MAX_BYTES + 1)
        except zlib.error:
            raise _Failure("invalid response encoding") from None
        if len(data) > MAX_BYTES:
            raise _Failure("decoded response size limit")
        if not decoder.eof or decoder.unused_data or decoder.unconsumed_tail:
            raise _Failure("incomplete or invalid response encoding")
    try:
        result = json.loads(data.decode("utf-8-sig"))
    except (ValueError, RecursionError):
        raise _Failure("invalid JSON response") from None
    if not isinstance(result, dict):
        raise _Failure("unexpected JSON response")
    return result


def request_json(endpoint, method, headers, body=None, *, timeout=8):
    """Use only the pinned destination from destination(). Never follow redirects or retry a POST."""
    host, port, address, path = endpoint
    if method not in ("GET", "POST") or not 0 < timeout <= 30:
        raise ValueError
    headers = {**headers, "Host": host if port == 443 else f"{host}:{port}", "Accept":"application/json",
               "Accept-Encoding":"identity"}
    pool = urllib3.HTTPSConnectionPool(address, port=port, server_hostname=host, assert_hostname=host,
                                      cert_reqs="CERT_REQUIRED", retries=False,
                                      timeout=urllib3.Timeout(connect=min(3, timeout), read=max(1, timeout-3), total=timeout))
    deadline = time.monotonic()+timeout
    try:
        response = pool.urlopen(method, path, headers=headers, body=body, redirect=False, retries=False,
                                preload_content=False, decode_content=False)
        try:
            return _read_json(response, deadline)
        finally:
            response.close()
    finally:
        pool.close()


def _get(endpoints, headers, suffix):
    deadline = time.monotonic() + 8
    for host, port, address, path in endpoints:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            return request_json((host, port, address, path + suffix), "GET", headers, timeout=remaining)
        except (urllib3.exceptions.NewConnectionError, urllib3.exceptions.ConnectTimeoutError, ConnectionRefusedError):
            # No HTTP response. Only catalogue GETs can try another validated address.
            continue
        except (urllib3.exceptions.SSLError, ssl.SSLError):
            raise _Failure("TLS verification or handshake failed") from None
        except (urllib3.exceptions.ReadTimeoutError, TimeoutError):
            raise _Failure("response timeout") from None
        except (urllib3.exceptions.HTTPError, OSError):
            raise _Failure("HTTP connection interrupted") from None
    raise _Failure("connection failed on the available public routes")


def _fetch(doc):
    try:
        api, base = provider_base(doc)
    except (ValueError, ImportError, AttributeError):
        raise _Failure("provider does not support discovery") from None
    try:
        endpoints = _destinations(base + "/models")
    except _Failure:
        raise
    except ValueError:
        raise _Failure("a public HTTPS destination is required") from None
    try:
        key = doc.get_password("api_key", raise_exception=False) or ""
    except Exception:
        raise _Failure("saved credential unavailable") from None
    if (not key and (not doc.api or api in ("anthropic_messages", "gemini"))) or (
            key and not re.fullmatch(r"[!-~]{1,4096}", key)):
        raise _Failure("missing or invalid saved credential")
    headers = {}
    suffix = ""
    if api == "anthropic_messages":
        headers.update({"x-api-key":key,"anthropic-version":"2023-06-01"})
        suffix = "?limit=1000"
    elif api == "gemini":
        headers["x-goog-api-key"] = key
        suffix = "?pageSize=1000"
    elif key:
        headers["Authorization"] = "Bearer " + key

    result = _get(endpoints, headers, suffix)
    if result.get("has_more") or result.get("nextPageToken"):
        raise _Failure("the catalogue requires pagination")
    if result.get("error"):
        raise _Failure("provider reported an error")
    records = result.get("models" if api == "gemini" else "data")
    if records is None:
        records = result.get("models")
    if isinstance(records, dict):
        records = records.get("models", records.get("data"))
    if not isinstance(records, list):
        raise _Failure("no data or models array")
    if len(records) > MAX_MODELS:
        raise _Failure("more than 10,000 entries")
    ids = set()
    for item in records:
        if isinstance(item, str):
            item = {"id": item, "name": item}
        if not isinstance(item,dict):
            continue
        model = item.get("id") or item.get("model_id") or item.get("name")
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
    if records and not ids:
        raise _Failure("no compatible model IDs")
    return sorted(ids)


@frappe.whitelist(methods=["POST"])
def discover(provider: str):
    """Desk only. Return upstream IDs and links to already readable registrations."""
    frappe.only_for("System Manager")
    from muster_enterprise import compat
    if not compat.flow_installed():
        frappe.throw(compat.FLOW_NOTE)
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
    except _Failure as error:
        stage = error.stage
    except Exception:
        stage = "unexpected provider transport error"
    else:
        stage = None
    if stage:
        # Outside the exception handler, so no upstream error can leak through a traceback.
        frappe.throw(f"Couldn’t list models ({stage}). Check the saved connection or register a model manually.")
    prefix = provider + "/"
    registered = {}
    if ids and frappe.has_permission("Flow Model","read"):
        rows = frappe.get_list("Flow Model",filters={"provider":provider},
                               fields=["name","model_id"],order_by="name asc",limit_page_length=MAX_MODELS)
        for row in rows:
            name = row.get("name")
            if isinstance(name,str) and 0 < len(name) <= 140 and name.isprintable() and not set("<>").intersection(name):
                registered.setdefault(row["model_id"],name)
    return {"provider":provider,"models":[{"id":i,"registered":registered.get(prefix+i,"")} for i in ids]}
