"""Check the app against the real Frappe installed in this Python: v15 or v16.

Run it from the repository root with a Python that has Frappe installed (no bench or site needed):

    python compat/frappe_api.py

It fails when the app uses a Frappe module, name or call keyword that this Frappe lacks, or when a module
of the app does not import. Frappe Flow exists only in v16, so `frappe.flow` may appear only in the Flow
modules below, inside a function or a `try: ... except ImportError` (tests/flow_absent.py checks that they
stop at compat.flow_installed()). A line marked `# frappe-api: v16 only` is the v16 branch of a version check.
COMPAT.md lists every difference and where it is handled.
"""
import ast
import importlib
import inspect
import os
import pkgutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "muster_enterprise"
FLOW_MODULES = {"assigned_models", "flow_bridge", "flow_registry", "native_flow", "project_evidence", "thread_flow"}
# Set on a live connection only.
CONNECTION_ATTRIBUTES = {"_cursor"}
# Proxies that hold something else once a site is loaded; their attributes are not checked.
OPAQUE = {"session", "local", "conf", "request", "form_dict", "flags", "response", "qb", "lang"}


def database_instances():
    from frappe.database.mariadb.database import MariaDBDatabase
    from frappe.database.postgres.database import PostgresDatabase
    # The database logger writes to ../logs relative to the working directory.
    work = Path(tempfile.mkdtemp())
    (work / "logs").mkdir()
    (work / "sites").mkdir()
    cwd = os.getcwd()
    os.chdir(work / "sites")
    try:
        return [cls(host="127.0.0.1", user="check", password="check") for cls in (MariaDBDatabase, PostgresDatabase)]
    finally:
        os.chdir(cwd)


def cache_instance():
    from frappe.utils.redis_wrapper import RedisWrapper
    return RedisWrapper.__new__(RedisWrapper)


class Checker:
    def __init__(self, frappe):
        self.frappe = frappe
        self.proxies = {"db": database_instances(), "cache": [cache_instance()]}
        self.problems = []

    def resolve(self, parts):
        """The object frappe.<parts> names, "opaque" if it cannot be known without a site, or a reason string."""
        obj, path = self.frappe, "frappe"
        for i, part in enumerate(parts):
            if path == "frappe" and part in OPAQUE:
                return "opaque", None
            if path == "frappe" and part in self.proxies:
                rest = parts[i + 1:]
                if not rest:
                    return self.proxies[part][0], None
                if rest[0] in CONNECTION_ATTRIBUTES:
                    return "opaque", None
                missing = [type(o).__name__ for o in self.proxies[part] if not hasattr(o, rest[0])]
                if missing:
                    return None, f"frappe.{part}.{rest[0]} is missing on {', '.join(missing)}"
                found = getattr(self.proxies[part][0], rest[0])
                return (found, None) if len(rest) == 1 else ("opaque", None)
            nxt = getattr(obj, part, None)
            if nxt is None and inspect.ismodule(obj):
                try:
                    nxt = importlib.import_module(f"{path}.{part}")
                except ModuleNotFoundError:
                    nxt = None
            if nxt is None:
                return None, f"{path} has no {part}"
            obj, path = nxt, f"{path}.{part}"
        return obj, None

    def call(self, target, node, label, where):
        try:
            params = inspect.signature(target).parameters.values()
        except (TypeError, ValueError):
            return
        if any(p.kind is p.VAR_KEYWORD for p in params):
            return
        names = {p.name for p in params if p.kind in (p.POSITIONAL_OR_KEYWORD, p.KEYWORD_ONLY)}
        for keyword in node.keywords:
            if keyword.arg and keyword.arg not in names:
                self.problems.append(f"{where}: {label}() takes no keyword {keyword.arg}")

    def file(self, path):
        module = path.relative_to(APP).with_suffix("").as_posix().replace("/", ".")
        rel = f"muster_enterprise/{path.relative_to(APP).as_posix()}"
        text = path.read_text()
        tree = ast.parse(text, str(path))
        lines = text.splitlines()
        before = len(self.problems)
        parents = {child: node for node in ast.walk(tree) for child in ast.iter_child_nodes(node)}

        def guarded(node):
            """Inside a function, or in a try that catches ImportError."""
            while node in parents:
                node = parents[node]
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    return True
                if isinstance(node, ast.Try) and any(
                        isinstance(h.type, ast.Name) and h.type.id in ("ImportError", "ModuleNotFoundError") for h in node.handlers):
                    return True
            return False

        imported = {}
        for node in ast.walk(tree):
            where = f"{rel}:{getattr(node, 'lineno', 0)}"
            if isinstance(node, ast.ImportFrom) and node.module and node.module.split(".")[0] == "frappe":
                if node.module == "frappe.flow" or node.module.startswith("frappe.flow."):
                    if module not in FLOW_MODULES or not guarded(node):
                        self.problems.append(f"{where}: Frappe Flow import outside a guarded Flow module")
                    continue
                try:
                    source = importlib.import_module(node.module)
                except Exception as error:  # noqa: BLE001
                    if "object is not bound" in str(error):  # needs a site to import; checked on a bench
                        continue
                    self.problems.append(f"{where}: cannot import {node.module} ({type(error).__name__}: {error})")
                    continue
                for alias in node.names:
                    found = getattr(source, alias.name, None)
                    if found is None:
                        try:
                            found = importlib.import_module(f"{node.module}.{alias.name}")
                        except ImportError:
                            self.problems.append(f"{where}: {node.module} has no {alias.name}")
                            continue
                    imported[alias.asname or alias.name] = (f"{node.module}.{alias.name}", found)
            elif isinstance(node, ast.Attribute) and not isinstance(parents.get(node), ast.Attribute):
                parts, inner = [], node
                while isinstance(inner, ast.Attribute):
                    parts.append(inner.attr)
                    inner = inner.value
                if not (isinstance(inner, ast.Name) and inner.id == "frappe"):
                    continue
                parts.reverse()
                if parts[0] == "flow":
                    continue
                found, reason = self.resolve(parts)
                if found is None:
                    self.problems.append(f"{where}: {reason}")
            if isinstance(node, ast.Call):
                parts, inner = [], node.func
                while isinstance(inner, ast.Attribute):
                    parts.append(inner.attr)
                    inner = inner.value
                target = None
                if isinstance(inner, ast.Name) and inner.id == "frappe" and parts and parts[-1] != "flow":
                    parts.reverse()
                    found, _ = self.resolve(parts)
                    if found not in (None, "opaque"):
                        target = ("frappe." + ".".join(parts), found)
                elif isinstance(node.func, ast.Name) and node.func.id in imported:
                    target = imported[node.func.id]
                if target and callable(target[1]):
                    self.call(target[1], node, target[0], f"{rel}:{node.lineno}")
        # Drop problems on lines that are the v16 branch of a version check.
        self.problems[before:] = [p for p in self.problems[before:]
                                  if "# frappe-api: v16 only" not in lines[int(p.split(":")[1]) - 1]]


def main():
    import frappe
    sys.path.insert(0, str(ROOT))
    checker = Checker(frappe)
    files = sorted(p for p in APP.rglob("*.py") if "tests_local" not in p.parts)
    for path in files:
        checker.file(path)
    modules = [m.name for m in pkgutil.walk_packages([str(APP)], "muster_enterprise.") if ".tests_local" not in m.name]
    for name in modules:
        try:
            importlib.import_module(name)
        except Exception as error:  # noqa: BLE001
            checker.problems.append(f"{name}: does not import ({type(error).__name__}: {error})")
    flow = importlib.util.find_spec("frappe.flow") is not None
    print(f"Frappe {frappe.__version__} on Python {sys.version.split()[0]}, Flow {'present' if flow else 'absent'}: "
          f"{len(files)} files, {len(modules)} modules")
    for problem in checker.problems:
        print(problem)
    print(f"{len(checker.problems)} problems")
    return 1 if checker.problems else 0


if __name__ == "__main__":
    sys.exit(main())
