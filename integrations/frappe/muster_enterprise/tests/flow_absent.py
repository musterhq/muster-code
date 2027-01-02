"""A site without Frappe Flow, which is every Frappe v15 site. The other tests cover a site with Flow (v16).

frappe is a stub package here. Any frappe.* submodule imports as a stub, except frappe.flow, which v15 lacks.
"""
import importlib
import importlib.abc
import importlib.machinery
import pkgutil
import sys
import types
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


class PermissionError_(Exception):
    pass


class ValidationError(Exception):
    pass


def _module(name):
    module = types.ModuleType(name)
    module.__path__ = []
    stubs = {}
    module.__getattr__ = lambda attr: stubs.setdefault(attr, MagicMock(name=f"{name}.{attr}"))
    return module


class FrappeStub(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self, name, path, target=None):
        if name.startswith("frappe.") and not (name == "frappe.flow" or name.startswith("frappe.flow.")):
            return importlib.machinery.ModuleSpec(name, self, is_package=True)
        return None

    def create_module(self, spec):
        return _module(spec.name)

    def exec_module(self, module):
        pass


class Document:
    def get(self, key, default=None):
        return getattr(self, key, default)


def thrown(message, exc=None, *args, **kwargs):
    raise (exc or ValidationError)(message)


frappe = _module("frappe")
frappe.whitelist = lambda *a, **k: (lambda f: f)
frappe.throw = thrown
frappe.PermissionError = PermissionError_
frappe.ValidationError = ValidationError
frappe.DoesNotExistError = type("DoesNotExistError", (ValidationError,), {})
frappe._ = lambda text, *a, **k: text
frappe._dict = dict
frappe.conf = {}
sys.modules["frappe"] = frappe
sys.meta_path.insert(0, FrappeStub())
sys.modules["frappe.model.document"] = SimpleNamespace(Document=Document)

from muster_enterprise import compat  # noqa: E402

FLOW_DOCTYPES = ("Flow Model", "Flow Provider", "Flow Agent", "Flow Session", "Flow Tool", "Flow Run")


def flow_queries(*mocks):
    """Every call on the given mocks whose first argument is a Flow doctype."""
    return [c for m in mocks for c in m.mock_calls if c.args and c.args[0] in FLOW_DOCTYPES]


class WithoutFlow(unittest.TestCase):
    def setUp(self):
        frappe.local = SimpleNamespace(cache={})
        frappe.db = MagicMock(name="db")
        frappe.db.exists.return_value = True  # a Flow table check must not be what decides
        for name in ("get_doc", "get_list", "get_all", "has_permission"):
            setattr(frappe, name, MagicMock(name=name))
        frappe.session = SimpleNamespace(user="employee@example.test")
        frappe.conf = {}

    # Spec: MUS-SPEC-13-1338A
    def test_every_module_imports_without_flow(self):
        self.assertFalse(compat.flow_installed())
        with self.assertRaises(ImportError):
            importlib.import_module("frappe.flow.lib.tool")
        names = [m.name for m in pkgutil.walk_packages([str(ROOT / "muster_enterprise")], "muster_enterprise.")
                 if ".tests_local" not in m.name and ".patches." not in m.name]
        self.assertGreater(len(names), 80)
        for name in names:
            with self.subTest(module=name):
                importlib.import_module(name)
        hooks = importlib.import_module("muster_enterprise.hooks")
        self.assertEqual(hooks.boot_session, "muster_enterprise.compat.boot")
        targets = [hooks.after_install, hooks.after_migrate, hooks.boot_session,
                   *[m for methods in hooks.scheduler_events["cron"].values() for m in methods]]
        for path in targets:
            module, _, attr = path.rpartition(".")
            self.assertTrue(callable(getattr(importlib.import_module(module), attr)), path)

    # Spec: MUS-SPEC-13-1338A
    def test_project_evidence_is_a_plain_function_without_flow(self):
        from muster_enterprise import project_evidence
        self.assertIsNone(project_evidence.tool)
        self.assertTrue(callable(project_evidence.inspect_project_evidence))
        self.assertEqual(project_evidence.inspect_project_evidence.__name__, "inspect_project_evidence")
        frappe.session.user = "Guest"
        with self.assertRaises(PermissionError_):
            project_evidence.inspect_evidence("PRJ-1", "Task", "TASK-1", "Guest")

    # Spec: MUS-SPEC-13-1338B
    def test_models_come_from_site_profiles_only(self):
        from muster_enterprise import assigned_models
        frappe.conf = {"muster_models": {"Synthetic local": {"url": "http://127.0.0.1:9/v1", "model": "m"}}}
        self.assertEqual(assigned_models.available(), ["Synthetic local"])
        self.assertIsNone(assigned_models.resolve(assigned_models.PREFIX + "Any model"))
        self.assertEqual(assigned_models.resolve("Synthetic local")["model"], "m")
        with self.assertRaisesRegex(ValueError, "Frappe Flow"):
            assigned_models.transport({"name": "x", "custom": "", "base": "", "provider": "p", "model": "m"})
        self.assertEqual(flow_queries(frappe.get_doc, frappe.get_list, frappe.get_all, frappe.db.exists), [])

    # Spec: MUS-SPEC-13-1338B
    def test_gateway_catalog_needs_flow(self):
        from muster_enterprise import provider_catalog, workspace_catalog
        self.assertEqual(workspace_catalog.registered("main"), set())
        frappe.only_for = MagicMock()
        with self.assertRaisesRegex(ValidationError, "Available when Frappe Flow is installed"):
            workspace_catalog.sync("WS-1")
        with self.assertRaisesRegex(ValidationError, "Available when Frappe Flow is installed"):
            provider_catalog.discover("main")
        self.assertEqual(flow_queries(frappe.get_doc, frappe.get_list, frappe.get_all), [])

    # Spec: MUS-SPEC-13-1338C
    def test_flow_only_features_hide_without_error(self):
        from muster_enterprise import native_flow, thread_flow
        row = SimpleNamespace(name="WS-1", flow_enabled=1, flow_native=1)
        self.assertFalse(native_flow.visible(row, "employee@example.test"))
        with self.assertRaises(thread_flow.Denied):
            thread_flow._binding("employee@example.test", "WS-1")
        for call in (lambda: native_flow.callback("progress"), lambda: native_flow.interact("WS-1", "poll")):
            with self.assertRaises(PermissionError_):
                call()
        self.assertEqual(flow_queries(frappe.get_doc, frappe.db.get_value), [])

    # Spec: MUS-SPEC-13-1338C
    def test_workspace_refuses_flow_and_desk_is_told(self):
        from muster_enterprise.muster_enterprise.doctype.muster_workspace.muster_workspace import MusterWorkspace

        class Workspace(MusterWorkspace):
            def __getattr__(self, name):  # every other field is empty
                return None

            def is_new(self):
                return False

            def has_value_changed(self, field):
                return False

        frappe.conf = {"muster_models": {"Synthetic local": {"url": "http://127.0.0.1:9/v1", "model": "m"}}}
        doc = Workspace()
        doc.__dict__.update(allow_agent=1, agent_profile="Synthetic local", flow_enabled=1, flow_agent="Agent")
        with self.assertRaisesRegex(ValidationError, "Available when Frappe Flow is installed"):
            doc.validate()
        boot = SimpleNamespace()
        compat.boot(boot)
        self.assertIs(boot.muster_flow_installed, False)
        js = (ROOT / "muster_enterprise/muster_enterprise/doctype/muster_workspace/muster_workspace.js").read_text()
        self.assertIn("frappe.boot.muster_flow_installed", js)
        self.assertIn("Available when Frappe Flow is installed.", js)


class FlowLinks(unittest.TestCase):
    def setUp(self):
        frappe.local = SimpleNamespace(cache={})
        frappe.db = MagicMock(name="db")
        frappe.delete_doc = MagicMock()
        frappe.clear_cache = MagicMock()
        self.made = []
        sys.modules["frappe.custom.doctype.property_setter.property_setter"] = SimpleNamespace(
            make_property_setter=lambda *args, **kwargs: self.made.append(args[:4]))

    def tearDown(self):
        sys.modules.pop("frappe.flow", None)

    # Spec: MUS-SPEC-13-1338C
    def test_flow_links_are_text_without_flow_and_links_again_with_it(self):
        frappe.db.get_value.return_value = None
        compat.sync_flow_links()
        self.assertEqual(self.made, [("Muster Workspace", "flow_agent", "fieldtype", "Data"),
                                     ("Muster Workspace", "flow_agent", "options", "")])
        frappe.clear_cache.assert_called_once_with(doctype="Muster Workspace")
        sys.modules["frappe.flow"] = types.ModuleType("frappe.flow")
        frappe.local = SimpleNamespace(cache={})
        frappe.db.exists.return_value = True
        frappe.db.get_value.return_value = "PS-1"
        compat.sync_flow_links()
        self.assertEqual(frappe.delete_doc.call_count, 2)
        self.assertEqual(len(self.made), 2)


class WithFlow(unittest.TestCase):
    def setUp(self):
        frappe.local = SimpleNamespace(cache={})
        frappe.db = MagicMock(name="db")

    def tearDown(self):
        for name in [n for n in sys.modules if n == "frappe.flow" or n.startswith("frappe.flow.")]:
            del sys.modules[name]

    # Spec: MUS-SPEC-13-1338A
    def test_flow_needs_its_code_and_its_tables(self):
        sys.modules["frappe.flow"] = types.ModuleType("frappe.flow")
        frappe.db.exists.return_value = False
        self.assertFalse(compat.flow_installed())  # v16 code, but the site has no Flow tables yet
        frappe.local = SimpleNamespace(cache={})
        frappe.db.exists.return_value = True
        self.assertTrue(compat.flow_installed())
        frappe.db.exists.return_value = False
        self.assertTrue(compat.flow_installed())  # cached for the request
        frappe.db.exists.assert_called_with("DocType", "Flow Model")

    # Spec: MUS-SPEC-13-1338A
    def test_project_evidence_registers_as_a_flow_tool(self):
        registered = []
        tool_module = types.ModuleType("frappe.flow.lib.tool")
        tool_module.ToolContext = object
        tool_module.tool = lambda f: registered.append(f) or ("Tool", f)
        sys.modules.update({"frappe.flow": types.ModuleType("frappe.flow"), "frappe.flow.lib": types.ModuleType("frappe.flow.lib"),
                            "frappe.flow.lib.tool": tool_module})
        forget = lambda: (sys.modules.pop("muster_enterprise.project_evidence", None),
                          sys.modules["muster_enterprise"].__dict__.pop("project_evidence", None))
        forget()
        try:
            project_evidence = importlib.import_module("muster_enterprise.project_evidence")
            self.assertEqual(project_evidence.inspect_project_evidence, ("Tool", registered[0]))
            self.assertEqual(registered[0].__name__, "inspect_project_evidence")
            self.assertEqual(registered[0].__doc__, project_evidence.inspect_evidence.__doc__)
        finally:
            forget()


class VersionDifferences(unittest.TestCase):
    def setUp(self):
        frappe.local = SimpleNamespace(cache={"site|key": "stale"})

    # Spec: MUS-SPEC-13-1338D
    def test_shared_cache_read_on_v15_and_v16(self):
        class V15Cache:
            def make_key(self, key, user=None, shared=False):
                return "site|" + key

            def get_value(self, key, generator=None, user=None, expires=False, shared=False):
                self.read = (key, expires, frappe.local.cache.get(self.make_key(key)))
                return "fresh"

        frappe.cache = V15Cache()
        self.assertEqual(compat.shared_value("key"), "fresh")
        self.assertEqual(frappe.cache.read, ("key", True, None))  # the stale per-request copy was dropped

        class V16Cache:
            def get_value(self, key, generator=None, user=None, expires=False, shared=False, *, use_local_cache=True):
                self.read = (key, use_local_cache)
                return "fresh"

        frappe.local = SimpleNamespace(cache={"site|key": "stale"})
        frappe.cache = V16Cache()
        self.assertEqual(compat.shared_value("key"), "fresh")
        self.assertEqual(frappe.cache.read, ("key", False))
        self.assertEqual(frappe.local.cache, {"site|key": "stale"})  # v16 skips the copy by itself

    # Spec: MUS-SPEC-13-1338D
    def test_public_oauth_client_on_v15_and_v16(self):
        self.assertTrue(compat.public_client(SimpleNamespace()))  # v15: the token endpoint never checks a secret
        self.assertFalse(compat.public_client(SimpleNamespace(is_public_client=lambda: False)))
        self.assertTrue(compat.public_client(SimpleNamespace(is_public_client=lambda: True)))

    # Spec: MUS-SPEC-13-1338D
    def test_mail_accounts_skip_fields_v15_lacks(self):
        from muster_enterprise import mailbox
        frappe.session = SimpleNamespace(user="employee@example.test")
        frappe.db = MagicMock()
        frappe.db.get_value.return_value = "employee@example.test"
        v15 = {"name", "email_id", "service", "auth_method", "connected_app", "connected_user", "backend_app_flow"}
        frappe.get_meta = lambda doctype: SimpleNamespace(has_field=lambda f: f in v15)
        frappe.get_all = MagicMock(side_effect=lambda doctype, **kw: ["Mail"] if doctype == "User Email" else [])
        mailbox._accounts("employee@example.test", sorted(mailbox.SERVICES)[0])
        fields = frappe.get_all.call_args_list[-1].kwargs["fields"]
        self.assertEqual(set(fields), v15)

    # Spec: MUS-SPEC-13-1338D
    def test_unique_columns_quoted_on_v15_postgres_only(self):
        for version, db, expected in (("15.99.0", "postgres", ['"workspace"', '"user"']), ("16.69.1", "postgres", ["workspace", "user"]),
                                      ("15.133.1", "mariadb", ["workspace", "user"])):
            frappe.__version__ = version
            frappe.db = MagicMock(db_type=db)
            compat.add_unique("Muster Model Assignment", ["workspace", "user"], "unique_pair")
            frappe.db.add_unique.assert_called_once_with("Muster Model Assignment", expected, "unique_pair")

    # Spec: MUS-SPEC-13-1338D
    def test_read_only_guard_only_where_frappe_has_it(self):
        frappe.db = SimpleNamespace()
        with compat.read_only():
            pass
        entered = []

        class Guard:
            def __enter__(self):
                entered.append(True)

            def __exit__(self, *exc):
                return False

        frappe.db = SimpleNamespace(read_only=Guard)
        with compat.read_only():
            pass
        self.assertEqual(entered, [True])


if __name__ == "__main__":
    unittest.main()
