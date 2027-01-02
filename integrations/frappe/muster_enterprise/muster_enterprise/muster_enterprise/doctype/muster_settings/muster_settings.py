import json

import frappe
from frappe.model.document import Document

ADDRESSES = {"site_address": "This site's web address", "mattermost_address": "Mattermost address",
             "hindsight_address": "Hindsight address"}


class MusterSettings(Document):
    def validate(self):
        from muster_enterprise import branding, memory_config as config, settings_models
        self.validate_integrations()
        settings_models.validate(self)
        branding.validate(self)
        selected = self.memory_profile or config.DEFAULT
        if config.publish_enabled(self) and selected not in config.profiles():
            frappe.throw("Choose an approved Hindsight destination or select Review only.")
        current = frappe.db.get_single_value("Muster Settings", "memory_profile") or config.DEFAULT
        if current != selected and frappe.db.exists("Muster Publication", {}):
            frappe.throw("This site already has memory history. Migrate it before changing the destination.")
        if (self.daily_limit or 0) < 0:
            frappe.throw("Use a daily budget of zero or more.")

    def validate_integrations(self):
        """Plain checks for the Integrations tab. JSON secrets are encrypted before they are stored."""
        from urllib.parse import urlsplit
        from muster_enterprise import config
        for field, label in ADDRESSES.items():
            value = (self.get(field) or "").strip().rstrip("/")
            self._put(field, value)
            if not value:
                continue
            parts = urlsplit(value)
            local = field == "hindsight_address" and parts.scheme == "http" and parts.hostname in ("127.0.0.1", "::1")
            if (not (parts.scheme == "https" or local) or not parts.hostname or parts.username or parts.password
                    or parts.path or parts.query or parts.fragment):
                frappe.throw(f"{label}: use an https address with nothing after the name, for example "
                             "https://example.com.")
        for key, (field, kind) in config.FIELDS.items():
            if kind == config.DATA and field in ("node_path", "soffice_path", "hindsight_state_folder"):
                value = (self.get(field) or "").strip()
                self._put(field, value)
                if value and not value.startswith("/"):
                    frappe.throw(f"{self._label(field)}: use a full path that starts with /.")
            if kind != config.JSON:
                continue
            text = (self.get(field) or "").strip()
            if not text:
                self._put(field, "")
                continue
            try:
                value = json.loads(text)
            except ValueError:
                frappe.throw(f"{self._label(field)} isn't valid JSON. Check for a missing comma, quote or bracket.")
            if not isinstance(value, (dict, list)):
                frappe.throw(f"{self._label(field)} must be a JSON object or list.")
            self._put(field, json.dumps(config.encrypt_secrets(value), indent=1))

    def _put(self, field, value):
        if (self.get(field) or "") != value:
            self.set(field, value)

    def _label(self, field):
        try:
            return self.meta.get_label(field)
        except Exception:
            return field.replace("_", " ").capitalize()
