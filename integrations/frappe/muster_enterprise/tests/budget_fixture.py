"""Shared offline stand-in for the budget ledger: real admission logic, in-memory entries, no locks."""
import sys
from contextlib import nullcontext
from unittest.mock import MagicMock, patch

# Bench-only libraries. The desktop CI runs these suites with a plain python3; every network call is patched.
for _name in ("requests", "urllib3"):
    try:
        __import__(_name)
    except ImportError:
        sys.modules[_name] = MagicMock()


class Ledger:
    """Replaces budget's four side-effect functions. ``entries`` holds every reservation by name."""

    def __init__(self, budget):
        self.budget = budget
        self.entries = {}
        self.locks = []
        self.commits = 0

    def _lock(self, name, timeout, blocking_timeout):
        self.locks.append(name)
        return nullcontext()

    def _commit(self):
        self.commits += 1

    def _insert(self, fields):
        name = "B%d" % (len(self.entries) + 1)
        self.entries[name] = dict(fields)
        return name

    def _write(self, name, fields):
        self.entries[name].update(fields)

    def start(self, case):
        for name in ("_lock", "_commit", "_insert", "_write"):
            patcher = patch.object(self.budget, name, getattr(self, name))
            patcher.start()
            case.addCleanup(patcher.stop)
        return self


def stub(case, budget):
    return Ledger(budget).start(case)
