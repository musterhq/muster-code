"""Workspace team limits in project_delegation: enabled roles, job caps, depth, children and locks."""
import datetime
import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch

HARNESS = Path(__file__).resolve().parents[2] / "tests" / "project_delegation.py"
spec = importlib.util.spec_from_file_location("delegation_harness", HARNESS)
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
flow, frappe, WORK = base.flow, base.frappe, base.WORK
from muster_enterprise import team_config  # noqa: E402


def policy(**over):
    value = dict(roles=None, roster=0, concurrent=0, children=0, depth=0, members={})
    value.update(over)
    return value


class Limits(unittest.TestCase):
    base_setup = base.Delegation.setUp
    doc = base.Delegation.doc
    root = base.Delegation.root
    leased_root = base.Delegation.leased_root
    child = base.Delegation.child
    tick = base.Delegation.tick

    def setUp(self):
        self.base_setup()
        self.policies, self.locks, self.counted = {"north": policy()}, [], []
        patcher = patch.object(team_config, "policy", side_effect=self.policy)
        patcher.start()
        self.addCleanup(patcher.stop)
        gate = patch.object(flow, "_configured", return_value=True)
        gate.start()
        self.addCleanup(gate.stop)
        frappe.get_all.side_effect = self.get_all
        frappe.db.get_values = lambda dt, fieldname, **kw: self.get_all(dt, fields=fieldname, **kw)

    def policy(self, workspace, lock=False):
        self.locks.append(lock)
        return self.policies.get(workspace)

    def get_all(self, doctype, filters=None, fields=None, pluck=None, for_update=False, **kw):
        filters = dict(filters or {})
        expiry = filters.pop("lease_expires", None)
        rows = [r for r in self.store.tables[doctype].values() if base.matches(r, filters)]
        if expiry:
            rows = [r for r in rows if r.get("lease_expires") and r["lease_expires"] > expiry[1]]
        if for_update:
            self.counted.append(filters.get("workspace"))
        if pluck:
            return [r[pluck] for r in rows]
        return [{field: r.get(field) for field in fields} for r in rows]

    def test_inherited_zero_limits_keep_parallel_claims(self):
        root = self.leased_root()
        first = flow.claim(self.child(root["name"], "@ravi A")["name"], "ravi")
        second = flow.claim(self.child(root["name"], "@meera B")["name"], "meera")
        self.assertEqual((first["state"], second["state"]), ("claimed", "claimed"))
        self.policies["north"] = None
        self.assertEqual(self.child(root["name"], "@kiran C")["state"], "open")

    def test_disabled_role_is_refused_at_assignment(self):
        self.policies["north"] = policy(roles={"lead": 0})
        root = self.leased_root()
        with self.assertRaises(PermissionError):
            self.child(root["name"], "@ravi A")
        with self.assertRaises(PermissionError):
            flow.open_root("north", "T2", "@kiran Check")

    def test_role_revoked_while_queued_or_leased_is_denied_immediately(self):
        self.policies["north"] = policy(roles={"lead": 0, "dev": 0})
        root = self.leased_root()
        queued = self.child(root["name"], "@ravi A")
        running = flow.claim(self.child(root["name"], "@meera B")["name"], "meera")
        self.policies["north"] = policy(roles={"lead": 0})
        with self.assertRaises(PermissionError):
            flow.claim(queued["name"], "ravi")
        with self.assertRaises(PermissionError):
            flow.heartbeat(running["name"], "meera", int(running["lease_no"]))
        with self.assertRaises(PermissionError):
            flow.complete(running["name"], "meera", int(running["lease_no"]), "Done")
        self.assertEqual(self.store.work(queued["name"])["state"], "open")
        self.assertEqual(self.store.work(running["name"])["state"], "claimed")

    def test_role_limit_ignores_paused_work(self):
        self.policies["north"] = policy(roles={"lead": 0, "dev": 1})
        root = self.leased_root()
        first = flow.claim(self.child(root["name"], "@ravi A")["name"], "ravi")
        second = self.child(root["name"], "@meera B")
        with self.assertRaises(PermissionError):
            flow.claim(second["name"], "meera")
        flow.pause(first["name"], "asha")
        self.assertEqual(flow.claim(second["name"], "meera")["state"], "claimed")

    def test_workspace_limit_frees_expired_leases(self):
        self.policies["north"] = policy(concurrent=1)
        root = self.leased_root()
        part = self.child(root["name"], "@ravi A")
        with self.assertRaises(PermissionError):
            flow.claim(part["name"], "ravi")
        self.tick(601)
        self.assertEqual(flow.claim(part["name"], "ravi")["state"], "claimed")

    def test_member_limit_counts_under_workspace_lock(self):
        self.policies["north"] = policy(members={"ravi": 1})
        root = self.leased_root()
        flow.claim(self.child(root["name"], "@ravi A")["name"], "ravi")
        second = self.child(root["name"], "@ravi B")
        self.locks.clear()
        self.counted.clear()
        with self.assertRaises(PermissionError):
            flow.claim(second["name"], "ravi")
        self.assertIn(True, self.locks)
        self.assertEqual(self.counted, ["north"])

    def test_children_and_depth_tighten_site_limits(self):
        self.policies["north"] = policy(children=1, depth=1)
        root = self.leased_root()
        part = flow.claim(self.child(root["name"], "@ravi A")["name"], "ravi")
        with self.assertRaises(PermissionError):
            self.child(root["name"], "@meera B")
        with self.assertRaises(PermissionError):
            self.child(part["name"], "@dev2 C", holder="ravi")

    def test_depth_lowered_while_queued_blocks_claim(self):
        root = self.leased_root()
        part = flow.claim(self.child(root["name"], "@ravi A")["name"], "ravi")
        deep = self.child(part["name"], "@dev2 C", holder="ravi")
        self.policies["north"] = policy(depth=1)
        with self.assertRaises(PermissionError):
            flow.claim(deep["name"], "dev2")

    def test_other_workspace_jobs_do_not_count(self):
        self.policies["north"] = policy(concurrent=1)
        self.store.tables[WORK]["far"] = dict(name="far", workspace="south", state="claimed", role="Lead",
                                              lease_holder="asha",
                                              lease_expires=self.clock + datetime.timedelta(hours=1))
        self.assertEqual(self.leased_root()["state"], "claimed")

    def test_lowered_limit_denies_renewal_and_report(self):
        root = self.leased_root()
        part = flow.claim(self.child(root["name"], "@ravi A")["name"], "ravi")
        self.policies["north"] = policy(concurrent=1)
        with self.assertRaises(PermissionError):
            flow.heartbeat(part["name"], "ravi", int(part["lease_no"]))
        with self.assertRaises(PermissionError):
            flow.complete(part["name"], "ravi", int(part["lease_no"]), "Done")

    def test_roster_over_limit_denies(self):
        root = self.root()
        self.policies["north"] = policy(roster=4)
        with self.assertRaises(PermissionError):
            flow.claim(root["name"], "asha")

    def test_enabled_role_grants_no_tools(self):
        self.policies["north"] = policy(roles={"lead": 0, "qa": 0})
        root = self.leased_root()
        work = flow.claim(self.child(root["name"], "@kiran Check")["name"], "kiran")
        with self.assertRaises(PermissionError):
            flow.use_tool(work["name"], "kiran", int(work["lease_no"]), "search")


if __name__ == "__main__":
    unittest.main()
