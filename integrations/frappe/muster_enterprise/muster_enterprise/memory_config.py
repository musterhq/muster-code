"""Frappe administrators select an approved destination. Workers own secrets."""
import frappe
from muster_enterprise.config import get as setting, secret

PUBLISH = "Publish approved lessons"
RECALL = "Publish and recall approved lessons"
DEFAULT = "Site default"


def profiles():
    options = dict(setting("muster_hindsight_profiles") or {})
    if setting("muster_hindsight_url"):
        options[DEFAULT] = {"url": setting("muster_hindsight_url"),
                            "key": secret("muster_hindsight_key")}
    return options


def destination():
    site = frappe.get_single("Muster Settings")
    selected = site.memory_profile or DEFAULT
    profile = profiles().get(selected)
    if not profile or not profile.get("url"):
        raise OSError("Memory destination is unavailable")
    return profile


def publish_enabled(site):
    return bool(site.enabled and site.allow_learning and site.memory_mode in (PUBLISH, RECALL))


def recall_enabled(site):
    return bool(site.enabled and site.allow_learning and site.memory_mode == RECALL)


def check_service():
    """Check the authenticated bank listing, without returning bank IDs to the client."""
    import requests
    from urllib.parse import urlsplit

    profile = destination()
    origin = profile["url"].rstrip("/")
    url = urlsplit(origin)
    if (not url.hostname or url.username or url.password or url.path or url.query or url.fragment
            or not (url.scheme == "https" or (url.scheme == "http" and url.hostname in ("127.0.0.1", "::1")))
            or not profile.get("key")):
        return False
    with requests.Session() as session:
        session.trust_env = False
        response = session.get(origin + "/v1/default/banks",
            headers={"Authorization": "Bearer " + profile["key"]}, timeout=(3, 6), allow_redirects=False)
        return response.status_code == 200 and isinstance(response.json().get("banks"), list)
