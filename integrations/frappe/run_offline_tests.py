"""Run the vendored muster_enterprise tests that need no Frappe bench.

Each test file replaces `frappe` with an in-file stub (a Mock in sys.modules), so it runs in a plain Python with the
app's own dependencies. Each file runs in its own process, because the stubs are process-wide.

Not run here, with the reason:
  tests/*_db.py        need a bench and a disposable test site (they import the real frappe); see tests/disposable_sites.py
  tests/reconcile.py   is an operator CLI, not a test

Usage: python run_offline_tests.py [APP_DIR]   (default: ./muster_enterprise next to this file)
"""
import os
import subprocess
import sys
import time
from pathlib import Path

SKIP = {"reconcile.py": "operator CLI, not a test"}


def files(app):
    for path in sorted((app / "tests").glob("*.py")) + sorted((app / "muster_enterprise" / "tests_local").glob("*.py")):
        if path.name == "__init__.py":
            continue
        if path.name.endswith("_db.py"):
            yield path, "needs a bench and a disposable test site"
        elif path.parent.name == "tests" and path.name in SKIP:
            yield path, SKIP[path.name]
        else:
            yield path, None


def main():
    app = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent / "muster_enterprise").resolve()
    failed, passed, skipped = [], [], []
    github = bool(os.environ.get("GITHUB_ACTIONS"))
    for path, reason in files(app):
        name = path.relative_to(app).as_posix()
        if reason:
            skipped.append(name)
            print(f"skip {name}: {reason}", flush=True)
            continue
        if github:
            print(f"::group::{name}", flush=True)
        started = time.monotonic()
        run = subprocess.run([sys.executable, "-B", path.name], cwd=path.parent, capture_output=True, text=True, timeout=600)
        took = time.monotonic() - started
        if github:
            print(run.stdout + run.stderr, end="", flush=True)
            print("::endgroup::", flush=True)
        if run.returncode:
            failed.append(name)
            print(run.stdout + run.stderr if not github else "", end="")
            print((f"::error file={name}::" if github else "FAIL ") + f"{name} exited {run.returncode}", flush=True)
        else:
            passed.append(name)
            print(f"ok {name} ({took:.1f}s)", flush=True)
    print(f"\n{len(passed)} passed, {len(failed)} failed, {len(skipped)} skipped")
    for name in failed:
        print("failed: " + name)
    return 1 if failed or not passed else 0


if __name__ == "__main__":
    sys.exit(main())
