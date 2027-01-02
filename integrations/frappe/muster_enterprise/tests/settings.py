"""Muster Settings as the one place for integration settings. No network except a local fake server.

Run with python3 -B tests/settings.py. Every model-resolution case runs twice: with Flow installed and
with Flow absent (the Flow import raises ImportError and its DocTypes don't exist, as on Frappe v15).
"""
import json
import sys
import threading
import time
import types
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


class Invalid(Exception):
    pass


def throw(message, *args):
    raise Invalid(message)


frappe = sys.modules["frappe"] = Mock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.throw = throw
frappe._dict = dict
frappe.conf = {}

# Encrypted storage stand-ins: reversible, and never equal to the plain text.
passwords = types.ModuleType("frappe.utils.password")
VAULT = {}
passwords.encrypt = lambda text: "ENC:" + text[::-1]
passwords.decrypt = lambda text: text[4:][::-1]
passwords.get_decrypted_password = lambda dt, name, field, raise_exception=True: VAULT.get((dt, name, field))
passwords.set_encrypted_password = lambda dt, name, value, field: VAULT.__setitem__((dt, name, field), value)
sys.modules["frappe.utils.password"] = passwords
document = types.ModuleType("frappe.model.document")
document.Document = type("Document", (), {})
sys.modules["frappe.model.document"] = document

from muster_enterprise import agent, assigned_models, config, settings_models, setup, workspace_catalog  # noqa: E402

SETTINGS = json.loads((ROOT / "muster_enterprise/muster_enterprise/doctype/muster_settings/muster_settings.json").read_text())
MODEL_ROW = json.loads((ROOT / "muster_enterprise/muster_enterprise/doctype/muster_model/muster_model.json").read_text())
SECRETS = ("gmail-secret-9f3", "github-secret-77a", "hindsight-key-5c1", "model-key-abc123", "router-key-xyz9")


class Row(dict):
    __getattr__ = dict.get

    def __setattr__(self, key, value):
        self[key] = value


class Store:
    """Muster Settings (a Single) plus its Models table, as Frappe would keep them."""

    def __init__(self):
        self.singles, self.models = {}, []

    def doc(self):
        doc = Row(self.singles)
        doc["models"] = [Row(r) for r in self.models]
        return doc

    def set_secret(self, field, value):
        VAULT[(config.DOCTYPE, config.DOCTYPE, field)] = value
        self.singles[field] = "*" * len(value)

    def add_model(self, name, key=None, **values):
        row = {**dict(name=name, idx=len(self.models) + 1, enabled=1, connection="OpenAI-compatible", roles=""), **values}
        self.models.append(row)
        if key:
            VAULT[("Muster Model", name, "api_key")] = key
        return row


class FakeProvider(BaseHTTPRequestHandler):
    routes, seen = {}, []

    def _answer(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length).decode() if length else ""
        FakeProvider.seen.append(dict(method=self.command, path=self.path, headers=dict(self.headers), body=body))
        status, payload, delay = FakeProvider.routes.get(self.path, (404, {"error": "not found"}, 0))
        if delay:
            time.sleep(delay)
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = _answer

    def log_message(self, *args):
        pass


class Base(unittest.TestCase):
    flow = True

    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeProvider)
        cls.origin = "http://127.0.0.1:%d" % cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        VAULT.clear()
        FakeProvider.routes, FakeProvider.seen = {}, []
        self.store = store = Store()
        frappe.reset_mock()
        frappe.conf = {}
        frappe.session.user = "staff@example.com"
        frappe.get_roles = lambda user=None: ["Employee", "Site Lead"]
        frappe.get_cached_doc = lambda dt, *a: store.doc()
        frappe.get_single = lambda dt: store.doc()
        frappe.get_meta = Mock(side_effect=LookupError)
        frappe.db.get_single_value = lambda dt, field: store.singles.get(field)
        frappe.db.set_single_value = lambda dt, field, value: store.singles.__setitem__(field, value)
        frappe.db.exists = self.exists
        frappe.db.count = lambda dt, filters=None: len(store.models) if dt == "Muster Model" else 0
        frappe.get_all = self.get_all
        frappe.get_doc = self.get_doc
        frappe.get_list = self.get_list
        self.flow_modules = {"frappe.flow": None, "frappe.flow.lib": None, "frappe.flow.lib.model": None} if not self.flow else {}
        self.modules = patch.dict(sys.modules, self.flow_modules)
        self.modules.start()
        self.addCleanup(self.modules.stop)

    # Flow present: its DocTypes exist. Flow absent: every Flow lookup fails like a missing app.
    def exists(self, dt, name=None, *args, **kwargs):
        if dt == "DocType":
            return self.flow and name in ("Flow Model", "Flow Provider")
        if dt == "Role":
            return name in ("Employee", "Site Lead", "Accounts User")
        return False

    def get_list(self, dt, **kwargs):
        if not self.flow:
            raise frappe.DoesNotExistError("DocType Flow Model not found")
        return ["Executor"] if not kwargs.get("start") else []

    def get_all(self, dt, filters=None, fields=None, **kwargs):
        if dt == "Muster Model":
            return [dict(label=r["label"]) for r in self.store.models]
        return []

    def get_doc(self, dt, name=None, **kwargs):
        if isinstance(dt, dict):
            store = self.store

            class Child(Row):
                def insert(self, **kw):
                    key = self.pop("api_key", None)
                    row = store.add_model("row-%d" % (len(store.models) + 1), key,
                                          **{k: v for k, v in self.items() if k not in ("doctype", "parent", "parenttype", "parentfield", "idx", "enabled", "connection")})
                    return row
            return Child(dt)
        if dt in ("Flow Model", "Flow Provider"):
            if not self.flow:
                raise ImportError("No module named 'frappe.flow'")
            if dt == "Flow Model":
                return Row(name="Executor", model_id="main/executor", enabled=1, embedding=0, provider="main", base_url="",
                           roles=[], has_permission=lambda x: True, model_params=lambda: {})
            return Row(name="main", enabled=1, api="chat_completions", base_url="https://router.example/v1")
        raise LookupError(dt)


class Precedence(Base):
    # Spec: MUS-SPEC-13-1338A (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338a)
    def test_settings_then_site_config(self):
        frappe.conf = {"muster_mattermost_origin": "https://old.example", "muster_github_client_id": "conf-id",
                       "muster_providers_enabled": 1, "muster_thread_tools": {"enabled": True}}
        self.assertEqual(config.get("muster_mattermost_origin"), "https://old.example")
        self.assertEqual(config.source("muster_mattermost_origin"), "site_config")
        self.store.singles["mattermost_address"] = "https://chat.example"
        self.assertEqual(config.get("muster_mattermost_origin"), "https://chat.example")
        self.assertEqual(config.source("muster_mattermost_origin"), "settings")
        self.store.singles["mattermost_address"] = "   "
        self.assertEqual(config.get("muster_mattermost_origin"), "https://old.example")
        # Switches: On and Off win, empty falls back.
        self.assertEqual(config.get("muster_providers_enabled"), 1)
        self.store.singles["connections_switch"] = "Off"
        self.assertEqual(config.get("muster_providers_enabled"), 0)
        self.store.singles["connections_switch"] = "On"
        frappe.conf["muster_providers_enabled"] = 0
        self.assertEqual(config.get("muster_providers_enabled"), 1)
        # JSON fields and presence checks.
        self.assertTrue(config.has("muster_thread_tools"))
        self.store.singles["thread_tools"] = '{"enabled": false}'
        self.assertEqual(config.get("muster_thread_tools"), {"enabled": False})
        self.store.singles["thread_tools"] = "{not json"
        self.assertEqual(config.get("muster_thread_tools"), {"enabled": True})
        self.assertFalse(config.has("muster_project_teams"))
        self.assertIsNone(config.get("muster_project_teams"))
        self.assertEqual(config.get("muster_project_teams", {}), {})

    # Spec: MUS-SPEC-13-1338A (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338a)
    def test_secrets_come_from_password_fields(self):
        frappe.conf = {"muster_github_client_secret": "conf-secret"}
        self.assertEqual(config.secret("muster_github_client_secret"), "conf-secret")
        self.assertTrue(config.is_set("muster_github_client_secret"))
        self.store.set_secret("github_client_secret", SECRETS[1])
        self.assertEqual(config.secret("muster_github_client_secret"), SECRETS[1])
        self.assertEqual(config.source("muster_github_client_secret"), "settings")
        self.assertNotIn(SECRETS[1], json.dumps(self.store.singles))
        # Secrets have their own reader: the general one refuses them, so no setting flows from the password store.
        with self.assertRaises(ValueError):
            config.get("muster_github_client_secret")
        with self.assertRaises(ValueError):
            config.secret("muster_github_client_id")
        with self.assertRaises(KeyError):
            config.require_secret("muster_atlassian_client_secret")

    # Spec: MUS-SPEC-13-1338A (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338a)
    def test_json_secrets_are_encrypted_at_rest_and_usable(self):
        stored = config.encrypt_secrets({"enabled": True, "secret": "whatsapp-signing-1",
                                         "accounts": {"a": {"secret": "account-secret-16ch"}}})
        text = json.dumps(stored)
        self.assertNotIn("whatsapp-signing-1", text)
        self.assertNotIn("account-secret-16ch", text)
        self.assertEqual(config.encrypt_secrets(stored), stored)  # Saving again changes nothing.
        self.store.singles["whatsapp_events"] = text
        value = config.get("muster_whatsapp_events")
        self.assertNotIn("secret", value)  # The WhatsApp reader decrypts secret_encrypted itself.
        self.assertEqual(passwords.decrypt(value["secret_encrypted"]), "whatsapp-signing-1")
        self.assertEqual(passwords.decrypt(value["accounts"]["a"]["secret_encrypted"]), "account-secret-16ch")
        # Readers that check exact keys still get exactly the keys they expect.
        binding = config.encrypt_secrets({"employee": "e", "workspace": "w", "access_token": "t-1", "computer": True})
        self.assertEqual(set(binding), {"employee", "workspace", "access_token_encrypted", "computer"})
        self.store.singles["thread_tools"] = json.dumps({"enabled": True, "bindings": [binding]})
        self.assertEqual(set(config.get("muster_thread_tools")["bindings"][0]), set(binding))
        self.store.singles["hindsight_destinations"] = json.dumps(config.encrypt_secrets({"EU": {"url": "https://m.example", "key": "k-1"}}))
        self.assertEqual(config.get("muster_hindsight_profiles")["EU"]["key"], "k-1")

    # Spec: MUS-SPEC-13-1338A (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338a)
    def test_loopback_switches_never_come_from_the_form(self):
        self.store.singles["google_local_consent"] = "On"
        frappe.conf = {}
        self.assertIsNone(config.get("muster_google_local_consent"))
        self.assertIn("muster_google_local_consent", config.SITE_CONFIG_ONLY)

    # Spec: MUS-SPEC-13-1338A (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338a)
    def test_no_direct_site_config_reads_remain(self):
        offenders = []
        for path in (ROOT / "muster_enterprise").glob("*.py"):
            if path.name == "config.py":
                continue
            for number, line in enumerate(path.read_text().splitlines(), 1):
                if ("frappe.conf" in line or 'getattr(frappe, "conf"' in line) and "disable_mcp_server" not in line:
                    offenders.append(f"{path.name}:{number}")
        self.assertEqual(offenders, [])


class Form(unittest.TestCase):
    # Spec: MUS-SPEC-13-1338B (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338b)
    def test_every_setting_has_a_plain_field(self):
        fields = {f["fieldname"]: f for f in SETTINGS["fields"]}
        self.assertEqual(len(fields), len(SETTINGS["fields"]))
        self.assertEqual(set(SETTINGS["field_order"]), set(fields))
        expected = {config.SECRET: "Password", config.JSON: "Code", config.DATA: "Data", config.SWITCH: "Select"}
        for key, (field, kind) in config.FIELDS.items():
            with self.subTest(key=key):
                self.assertIn(field, fields)
                self.assertEqual(fields[field]["fieldtype"], expected[kind])
                label, description = fields[field]["label"], fields[field].get("description", "")
                # No setting key names. The callback addresses people must copy are the only exception.
                self.assertNotRegex(label + description, r"muster_(?!enterprise\.(google|providers)\.callback)")
                self.assertNotIn("_", label)
                self.assertGreater(len(description), 30)
                if kind == config.SWITCH:
                    self.assertEqual(fields[field]["options"], "\nOn\nOff")
        for section in setup.SECTIONS:
            self.assertIn(section + "_status", fields)
        for name in ("api_key",):
            self.assertEqual({f["fieldname"]: f for f in MODEL_ROW["fields"]}[name]["fieldtype"], "Password")
        row = {f["fieldname"]: f for f in MODEL_ROW["fields"]}
        self.assertEqual(row["input_price_per_million"]["fieldtype"], "Currency")
        self.assertEqual(row["output_price_per_million"]["fieldtype"], "Currency")
        self.assertEqual(row["connection"]["options"], "OpenAI-compatible")

    # Spec: MUS-SPEC-13-1338J (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338j)
    def test_form_needs_no_flow(self):
        for field in SETTINGS["fields"] + MODEL_ROW["fields"]:
            self.assertFalse(str(field.get("options", "")).startswith("Flow "), field["fieldname"])
        script = (ROOT / "muster_enterprise/muster_enterprise/doctype/muster_settings/muster_settings.js").read_text()
        head = script[:script.index('const guide=')]
        self.assertLess(head.index("if (flow) {"), head.index('"Flow providers"'))
        self.assertIn('toggle_display("flow_section",flow)', script)


class SaveChecks(Base):
    # Spec: MUS-SPEC-13-1338A (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338a)
    def test_saving_encrypts_json_secrets_and_checks_addresses(self):
        from muster_enterprise.muster_enterprise.doctype.muster_settings.muster_settings import MusterSettings

        class Doc(MusterSettings):
            def __init__(self, **values):
                self.values, self.meta = dict(values), Mock(get_label=lambda field: "Label " + field)

            def get(self, key, default=None):
                return self.values.get(key, default)

            def set(self, key, value):
                self.values[key] = value

        doc = Doc(whatsapp_events='{"enabled": true, "secret": "plain-secret-1"}', site_address=" https://erp.example.com/ ",
                  hindsight_address="http://127.0.0.1:8888")
        doc.validate_integrations()
        self.assertNotIn("plain-secret-1", doc.values["whatsapp_events"])
        self.assertIn("secret_encrypted", doc.values["whatsapp_events"])
        self.assertEqual(doc.values["site_address"], "https://erp.example.com")
        for values, words in (({"thread_tools": "{oops"}, "isn't valid JSON"), ({"thread_tools": "3"}, "object or list"),
                              ({"site_address": "https://erp.example.com/desk"}, "nothing after the name"),
                              ({"mattermost_address": "http://chat.example.com"}, "https"),
                              ({"node_path": "node"}, "full path")):
            with self.subTest(values=values), self.assertRaises(Invalid) as caught:
                Doc(**values).validate_integrations()
            self.assertIn(words, str(caught.exception))


class Status(Base):
    # Spec: MUS-SPEC-13-1338C (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338c)
    def test_not_set_up_ready_problem(self):
        self.assertEqual(setup.section_status("github")["state"], setup.NOT_SET_UP)
        self.store.singles.update(github_client_id="Iv1.abc", site_address="https://erp.example.com", connections_switch="On")
        self.assertEqual(setup.section_status("github")["state"], setup.PROBLEM)
        self.assertIn("secret", setup.section_status("github")["message"])
        self.store.set_secret("github_client_secret", SECRETS[1])
        self.assertEqual(setup.section_status("github")["state"], setup.READY)
        self.store.singles["site_address"] = "http://erp.example.com"
        self.assertEqual(setup.section_status("github")["state"], setup.PROBLEM)

    # Spec: MUS-SPEC-13-1338E (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338e)
    def test_site_config_note_names_fields_never_values(self):
        frappe.conf = {"muster_google_enabled": 1, "muster_google_gmail_client_secret": SECRETS[0],
                       "muster_google_origin": "https://erp.example.com"}
        note = setup.section_status("google")["site_config"]
        self.assertIn("Google gmail client secret", note)
        self.assertEqual(setup.section_status("basics")["site_config"], ["Site address"])
        self.assertNotIn(SECRETS[0], json.dumps(note))


class NoLeak(Base):
    # Spec: MUS-SPEC-13-1338D (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338d)
    def test_secrets_never_reach_a_response(self):
        self.store.singles.update(site_address="https://erp.example.com", google_switch="On", connections_switch="On",
                                  google_gmail_client_id="id.apps.googleusercontent.com", github_client_id="Iv1.abc",
                                  hindsight_address=self.origin)
        self.store.set_secret("google_gmail_client_secret", SECRETS[0])
        self.store.set_secret("github_client_secret", SECRETS[1])
        self.store.set_secret("hindsight_key", SECRETS[2])
        self.store.add_model("row-1", SECRETS[3], label="Assistant", base_url=self.origin + "/v1", model_id="small")
        frappe.conf = {"muster_atlassian_client_secret": "conf-only-secret"}
        # Providers that echo whatever they were sent.
        echo = {"error": "invalid_client", "message": " ".join(SECRETS)}
        FakeProvider.routes = {"/google": (401, echo, 0), "/github": (200, echo, 0), "/v1/default/banks": (401, echo, 0),
                               "/v1/models": (401, echo, 0), "/v1/chat/completions": (401, echo, 0)}
        with patch.multiple(setup, GOOGLE_TOKEN=self.origin + "/google", GITHUB_TOKEN=self.origin + "/github"):
            output = [setup.overview()] + [setup.test_connection(s) for s in setup.TESTS]
            output.append(settings_models.test_model("row-1"))
        text = json.dumps(output)
        for secret in SECRETS[:4] + ("conf-only-secret",):
            self.assertNotIn(secret, text)
        self.assertIn("Google rejected the Gmail client secret", text)
        self.assertIn("Hindsight rejected the key", text)
        self.assertIn("rejected the API key", text)
        # The key travels only to its own provider, in the header.
        chat = [r for r in FakeProvider.seen if r["path"] == "/v1/chat/completions"][0]
        self.assertEqual(chat["headers"]["Authorization"], "Bearer " + SECRETS[3])
        frappe.only_for.assert_called_with("System Manager")

    # Spec: MUS-SPEC-13-1338G (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338g)
    def test_model_config_holds_no_key(self):
        self.store.add_model("row-1", SECRETS[3], label="Assistant", base_url="https://api.example.com/v1", model_id="small")
        resolved = assigned_models.resolve("Assistant")
        self.assertEqual(resolved, dict(kind="settings", name="row-1", label="Assistant",
                                        url="https://api.example.com/v1/chat/completions", model="small"))
        self.assertNotIn(SECRETS[3], json.dumps(resolved))


class TestConnection(Base):
    def google(self):
        self.store.singles.update(site_address="https://erp.example.com", google_switch="On",
                                  google_gmail_client_id="g.apps.googleusercontent.com",
                                  google_drive_client_id="d.apps.googleusercontent.com")
        self.store.set_secret("google_gmail_client_secret", SECRETS[0])
        self.store.set_secret("google_drive_client_secret", "drive-secret")

    # Spec: MUS-SPEC-13-1338D (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338d)
    def test_google_accepts_and_rejects(self):
        self.google()
        FakeProvider.routes = {"/token": (400, {"error": "invalid_grant"}, 0)}
        with patch.object(setup, "GOOGLE_TOKEN", self.origin + "/token"):
            result = setup.test_connection("google")
            self.assertEqual(result, dict(ok=True, state="Ready",
                                          message="Connected. Google accepted the sign-in details for Gmail and Google Drive."))
            sent = [r["body"] for r in FakeProvider.seen]
            self.assertTrue(all("code=muster-connection-test" in body for body in sent))
            self.assertIn("redirect_uri=https%3A%2F%2Ferp.example.com%2Fapi%2Fmethod%2Fmuster_enterprise.google.callback", sent[0])
            FakeProvider.routes = {"/token": (401, {"error": "invalid_client"}, 0)}
            result = setup.test_connection("google")
        self.assertFalse(result["ok"])
        self.assertIn("Google rejected the Gmail client secret. Copy them again from Google Cloud Console", result["message"])

    # Spec: MUS-SPEC-13-1338D (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338d)
    def test_github_and_hindsight(self):
        self.store.singles.update(site_address="https://erp.example.com", github_client_id="Iv1.abc",
                                  hindsight_address=self.origin)
        self.store.set_secret("github_client_secret", SECRETS[1])
        self.store.set_secret("hindsight_key", SECRETS[2])
        FakeProvider.routes = {"/gh": (200, {"error": "bad_verification_code"}, 0),
                               "/v1/default/banks": (200, {"banks": [{"id": "a"}, {"id": "b"}]}, 0)}
        with patch.object(setup, "GITHUB_TOKEN", self.origin + "/gh"):
            self.assertEqual(setup.test_connection("github")["message"], "Connected. GitHub accepted the app details.")
            FakeProvider.routes["/gh"] = (200, {"error": "incorrect_client_credentials"}, 0)
            self.assertIn("GitHub rejected the client ID or secret", setup.test_connection("github")["message"])
        self.assertEqual(setup.test_connection("hindsight")["message"], "Connected. Hindsight answered and has 2 memory banks.")
        banks = [r for r in FakeProvider.seen if r["path"] == "/v1/default/banks"][0]
        self.assertEqual(banks["headers"]["Authorization"], "Bearer " + SECRETS[2])

    # Spec: MUS-SPEC-13-1338D (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338d)
    def test_times_out(self):
        self.google()
        FakeProvider.routes = {"/slow": (400, {"error": "invalid_grant"}, 1.5)}
        with patch.multiple(setup, GOOGLE_TOKEN=self.origin + "/slow", TIMEOUT=0.5):
            started = time.monotonic()
            result = setup.test_connection("google")
        self.assertLess(time.monotonic() - started, 1.4)
        self.assertFalse(result["ok"])
        self.assertIn("didn't answer within 0.5 seconds", result["message"])
        self.assertEqual(setup.TIMEOUT, 10)

    # Spec: MUS-SPEC-13-1338D (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338d)
    def test_unknown_section_and_unreachable(self):
        with self.assertRaises(Invalid):
            setup.test_connection("nothing")
        self.store.singles.update(hindsight_address="http://127.0.0.1:9")
        self.store.set_secret("hindsight_key", SECRETS[2])
        self.assertIn("Couldn't reach Hindsight at 127.0.0.1", setup.test_connection("hindsight")["message"])


class Migration(Base):
    def site_config(self):
        frappe.conf = {
            "muster_google_enabled": 1, "muster_google_origin": "https://erp.example.com",
            "muster_providers_origin": "https://erp.example.com",
            "muster_google_gmail_client_id": "g.apps.googleusercontent.com",
            "muster_google_gmail_client_secret": SECRETS[0], "muster_github_client_id": "Iv1.conf",
            "muster_whatsapp_events": {"enabled": True, "secret": "signing-secret-1", "accounts": {}},
            "muster_automatic_orders": True, "muster_google_local_consent": True,
            "muster_models": {"Company gateway": {"kind": "chat", "url": "https://model.example.org/v1/chat/completions",
                                                  "key": SECRETS[3], "model": "approved"},
                              "On this Mac": {"kind": "apple", "binary": "/opt/muster-model"}},
        }
        return json.dumps(frappe.conf, sort_keys=True)

    # Spec: MUS-SPEC-13-1338F (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338f)
    def test_copies_once_and_never_overwrites_or_deletes(self):
        before = self.site_config()
        self.store.singles["github_client_id"] = "Iv1.admin"  # An administrator already chose this.
        from muster_enterprise.patches import settings_from_site_config
        settings_from_site_config.execute()
        singles = dict(self.store.singles)
        self.assertEqual(singles["github_client_id"], "Iv1.admin")
        self.assertEqual(singles["site_address"], "https://erp.example.com")
        self.assertEqual(singles["google_switch"], "On")
        self.assertEqual(singles["automatic_orders_switch"], "On")
        self.assertNotIn("google_local_consent", singles)
        self.assertEqual(VAULT[(config.DOCTYPE, config.DOCTYPE, "google_gmail_client_secret")], SECRETS[0])
        self.assertNotIn(SECRETS[0], json.dumps(singles))
        self.assertNotIn("signing-secret-1", singles["whatsapp_events"])
        self.assertEqual(passwords.decrypt(config.get("muster_whatsapp_events")["secret_encrypted"]), "signing-secret-1")
        self.assertEqual([m["label"] for m in self.store.models], ["Company gateway"])
        self.assertEqual(VAULT[("Muster Model", "row-1", "api_key")], SECRETS[3])
        self.assertNotIn("api_key", self.store.models[0])
        # Idempotent: a second migrate changes nothing. site_config is never touched.
        settings_from_site_config.execute()
        self.assertEqual(self.store.singles, singles)
        self.assertEqual(len(self.store.models), 1)
        self.assertEqual(json.dumps(frappe.conf, sort_keys=True), before)
        # The migrated model resolves from Muster Settings with the same label workspaces already store.
        self.assertEqual(assigned_models.resolve("Company gateway")["kind"], "settings")
        self.assertEqual(assigned_models.resolve("On this Mac"), {"kind": "apple", "binary": "/opt/muster-model"})

    # Spec: MUS-SPEC-13-1338F (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338f)
    def test_disagreeing_addresses_stay_in_site_config(self):
        frappe.conf = {"muster_google_origin": "https://a.example", "muster_providers_origin": "https://b.example"}
        self.assertEqual(setup.copy_keys(list(config.FIELDS)), [])
        self.assertEqual(config.get("muster_providers_origin"), "https://b.example")

    # Spec: MUS-SPEC-13-1338E (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338e)
    def test_copy_one_section(self):
        self.site_config()
        result = setup.copy_from_site_config("github")
        self.assertEqual(result, {"copied": ["Github client id"]})
        self.assertNotIn("google_switch", self.store.singles)
        self.assertEqual(setup.section_status("github")["site_config"], [])


class Models(Base):
    def rows(self):
        self.store.add_model("row-1", SECRETS[3], label="Assistant", base_url=self.origin + "/v1", model_id="small")
        self.store.add_model("row-2", None, label="Finance only", base_url="https://api.example.com/v1",
                             model_id="big", roles="Accounts User")
        self.store.add_model("row-3", None, label="Off", base_url="https://api.example.com/v1", model_id="x", enabled=0)

    # Spec: MUS-SPEC-13-1338G (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338g)
    def test_resolution_order_and_roles(self):
        self.rows()
        frappe.conf = {"muster_models": {"Assistant": {"kind": "chat", "url": "https://old.example/v1", "model": "old"},
                                         "Legacy": {"kind": "chat", "url": "https://old.example/v1", "model": "old"}}}
        self.assertEqual(assigned_models.resolve("Assistant")["kind"], "settings")  # Muster Settings first.
        self.assertEqual(assigned_models.resolve("Legacy")["model"], "old")  # Then site_config.
        self.assertIsNone(assigned_models.resolve("Finance only"))  # Role limit.
        self.assertIsNone(assigned_models.resolve("Off"))
        listed = assigned_models.available()
        expected = ["Assistant", "Legacy"] + (["Flow · Executor"] if self.flow else [])
        self.assertEqual(listed, sorted(expected))
        frappe.get_roles = lambda user=None: ["Accounts User"]
        self.assertEqual(assigned_models.resolve("Finance only")["model"], "big")
        flow = assigned_models.resolve("Flow · Executor")
        self.assertEqual(bool(flow), self.flow)

    # Spec: MUS-SPEC-13-1338J (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338j)
    def test_flow_can_be_turned_off(self):
        self.rows()
        self.store.singles["offer_flow_models"] = 0
        self.assertEqual(assigned_models.available(), ["Assistant"])
        self.assertIsNone(assigned_models.resolve("Flow · Executor"))
        self.assertFalse(assigned_models.flow_offered())
        self.store.singles["offer_flow_models"] = 1
        self.assertEqual(assigned_models.flow_offered(), self.flow)

    # Spec: MUS-SPEC-13-1338G (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338g)
    def test_agent_uses_the_key_only_at_call_time(self):
        self.rows()
        FakeProvider.routes = {"/v1/chat/completions": (200, {"choices": [{"message": {"content": "Hello"}}]}, 0)}
        resolved = agent.profile(Row(agent_profile="Assistant", name="WS"))
        self.assertEqual(agent.complete(resolved, "rules", "hi", 20), "Hello")
        call = FakeProvider.seen[-1]
        self.assertEqual(call["headers"]["Authorization"], "Bearer " + SECRETS[3])
        self.assertEqual(json.loads(call["body"])["model"], "small")
        # Disabled or changed after assignment: refused before any request.
        self.store.models[0]["enabled"] = 0
        with self.assertRaises(ValueError):
            agent.complete(resolved, "rules", "hi", 20)
        self.assertEqual(len(FakeProvider.seen), 1)

    # Spec: MUS-SPEC-13-1338G (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338g)
    def test_labels_and_addresses_are_checked(self):
        for label, problem in (("Flow · Mine", "Flow"), ("a/b", "slash"), ("", "name"), ("Good", "")):
            self.assertIn(problem, settings_models.label_problem(label) or "")
        self.assertTrue(settings_models.origin_ok("https://api.example.com/v1"))
        self.assertTrue(settings_models.origin_ok("http://127.0.0.1:11434/v1"))
        for bad in ("http://api.example.com/v1", "https://user:pw@api.example.com", "ftp://x", "https://x/v1?k=1"):
            self.assertFalse(settings_models.origin_ok(bad), bad)
        doc = Row(models=[Row(idx=1, label="A", base_url="https://x.example/v1/", model_id="m", roles="Nobody")])
        with self.assertRaises(Invalid) as caught:
            settings_models.validate(doc)
        self.assertIn("no role called “Nobody”", str(caught.exception))
        doc.models[0].roles = ""
        doc.models.append(Row(idx=2, label="a", base_url="https://x.example/v1", model_id="m"))
        with self.assertRaises(Invalid) as caught:
            settings_models.validate(doc)
        self.assertIn("already uses the name", str(caught.exception))

    # Spec: MUS-SPEC-13-1338I (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338i)
    def test_row_test_in_plain_words(self):
        self.rows()
        for status, payload, words in ((200, {"choices": [{"message": {"content": "OK"}}]}, "Assistant answered"),
                                       (401, {"error": "bad key"}, "rejected the API key"),
                                       (404, {}, "doesn't know this model"), (429, {}, "out of credit")):
            FakeProvider.routes = {"/v1/chat/completions": (status, payload, 0)}
            self.assertIn(words, settings_models.test_model("row-1")["message"])
        body = json.loads(FakeProvider.seen[-1]["body"])
        self.assertEqual(body["max_tokens"], 5)
        self.assertEqual(settings_models.test_model("missing")["message"], "Save the settings first, then test this model.")

    # Spec: MUS-SPEC-13-1338H (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338h)
    def test_router_fetch_and_add(self):
        self.store.singles["router_address"] = self.origin + "/v1"
        self.store.set_secret("router_key", SECRETS[4])
        FakeProvider.routes = {"/v1/models": (200, {"data": [{"id": "openai/gpt-4o-mini"}, {"id": "text-embedding-3-small"},
                                                             {"id": "whisper-1"}, {"id": "llama3"}]}, 0)}
        listed = settings_models.fetch_router()
        self.assertEqual(listed, {"models": [{"id": "llama3", "added": False}, {"id": "openai/gpt-4o-mini", "added": False}],
                                  "other": 2})
        self.assertEqual(FakeProvider.seen[0]["headers"]["Authorization"], "Bearer " + SECRETS[4])
        saved = []
        settings = Row(models=[])
        settings.append = lambda table, values: settings["models"].append(Row(values))
        settings.save = lambda: saved.append(True)
        frappe.get_doc = lambda dt, *a, **k: settings
        result = settings_models.add_router_models(json.dumps(["openai/gpt-4o-mini", "whisper-1", "made-up"]))
        self.assertEqual(result, {"added": ["openai · gpt-4o-mini"]})
        self.assertEqual(settings.models[0].model_id, "openai/gpt-4o-mini")
        self.assertEqual(settings.models[0].api_key, SECRETS[4])  # Frappe encrypts it on save.
        self.assertEqual(saved, [True])

    # Spec: MUS-SPEC-13-1338K (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338k)
    def test_workspace_router_catalog_from_settings(self):
        self.rows()
        data = workspace_catalog.prepare(dict(name="Assistant", provider="router", base=self.origin + "/v1",
                                              api="chat_completions"), ["small", "big", "tts-1"])
        data["source_type"] = "settings"
        with patch.object(workspace_catalog, "stored", side_effect=lambda w: data if w == "north" else {}), \
                patch.object(workspace_catalog, "check") as check:
            self.assertEqual(workspace_catalog.choices("north"), ["router/big", "router/small"])
            self.assertIn("router/big", assigned_models.available("north"))
            route = assigned_models.resolve("router/big", "north")
            self.assertEqual((route["kind"], route["model"], route["name"], route["selection"]),
                             ("settings", "big", "row-1", "router/big"))
            FakeProvider.routes = {"/v1/chat/completions": (200, {"choices": [{"message": {"content": "Hi"}}]}, 0)}
            self.assertEqual(agent.complete(route, "rules", "hello", 20), "Hi")
            check.assert_called_once_with(route)
            self.assertEqual(json.loads(FakeProvider.seen[-1]["body"])["model"], "big")
            self.assertIsNone(assigned_models.resolve("router/tts-1", "north"))
            self.store.models[0]["enabled"] = 0
            self.assertEqual(workspace_catalog.choices("north"), [])


class ModelsWithoutFlow(Models):
    flow = False

    # Spec: MUS-SPEC-13-1338J (docs/spec/clauses/13-1338-settings.md#mus-spec-13-1338j)
    def test_no_flow_import(self):
        self.assertFalse(assigned_models.flow_installed())
        with self.assertRaises(ImportError):
            __import__("frappe.flow.lib.model")
        self.assertIsNone(assigned_models.resolve("Flow · Executor"))
        flow_catalog = dict(source="Executor", provider="main", base="https://router.example/v1", api="chat_completions",
                            chat=["a"], other=[])
        with patch.object(workspace_catalog, "stored", return_value=flow_catalog):
            self.assertEqual(workspace_catalog.choices("north"), [])
            self.assertEqual(assigned_models.available("north"), [])


class StatusWithoutFlow(Status):
    flow = False


class MigrationWithoutFlow(Migration):
    flow = False


if __name__ == "__main__":
    unittest.main()
