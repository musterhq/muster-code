"""Automatic orders (#1338): one job per rule, retry classification, and a person's approval before merge."""
import datetime
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
sys.modules["frappe.utils"] = frappe.utils
sys.modules["frappe.utils.password"] = frappe.utils.password
sys.modules["frappe.model"] = frappe.model
sys.modules["frappe.model.workflow"] = frappe.model.workflow


def _throw(message="Not permitted", exc=None, *a, **k):
    raise (exc or PermissionError)(message)
from muster_enterprise import agent, automatic_orders as orders, budget, merge_approvals, private_delivery as delivery

NOW = datetime.datetime(2027, 1, 2, 10, 0)
HEAD = "a" * 40


class Doc(dict):
    __getattr__ = dict.get

    def update(self, *a, **k):
        dict.update(self, *a, **k)


def rule(**kw):
    return Row(**dict(name="R1", enabled=1, begins=NOW - datetime.timedelta(hours=1), ends=NOW + datetime.timedelta(hours=5),
                      employee="maya@example.test", workspace="north", operation="Deliver module",
                      repository="acme/tool", version_tag="v1.0.0", **kw))


class Jobs(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.local.request = None
        frappe.conf = {"muster_automatic_orders": True}
        frappe.utils.now_datetime.return_value = NOW
        frappe.session.user = "worker"

    # Spec: MUS-SPEC-14-1338A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338a)
    def test_tick_enqueues_one_long_job_per_rule(self):
        frappe.get_all.return_value = ["R1", "R2"]
        with patch.object(orders, "process") as inline:
            orders.tick()
        inline.assert_not_called()
        calls = frappe.enqueue.call_args_list
        self.assertEqual([c.kwargs["name"] for c in calls], ["R1", "R2"])
        for call in calls:
            self.assertEqual(call.args, ("muster_enterprise.automatic_orders.process",))
            self.assertEqual((call.kwargs["queue"], call.kwargs["timeout"], call.kwargs["deduplicate"]),
                             ("long", orders.RULE_TIMEOUT, True))
            self.assertEqual(call.kwargs["job_id"], "muster-work-rule-" + call.kwargs["name"])
        frappe.enqueue.reset_mock()
        frappe.conf = {}
        orders.tick()
        frappe.enqueue.assert_not_called()

    # Spec: MUS-SPEC-14-1338B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338b)
    def test_only_real_refusals_block(self):
        temporary = (agent.ProviderError(status=429), agent.ProviderError(status=503),
                     agent.ProviderError(timeout=True), delivery.CodeHostError(502, "GET"),
                     delivery.CodeHostError(429, "POST"), ConnectionError("Code host unavailable"),
                     TimeoutError(), RuntimeError("Merge was not confirmed"))
        refusals = (agent.ProviderError(status=401), agent.ProviderError(status=400), delivery.CodeHostError(422, "PUT"),
                    frappe.PermissionError("No delivery grant"), ValueError("Independent review requested changes"))
        for exc in temporary:
            self.assertFalse(orders.terminal(exc), exc)
        for exc in refusals:
            self.assertTrue(orders.terminal(exc), exc)
        self.assertEqual([orders._delay(n) for n in (1, 2, 3, 7, 12)], [60, 120, 240, 3600, 3600])

    def run_failing(self, exc, attempts=0):
        doc = Doc(name="O1", rule="R1", phase="Working", attempts=attempts, next_try=None, journal="{}")
        stored = {}
        frappe.get_doc.side_effect = lambda kind, name=None, **k: rule() if kind == orders.RULE else doc
        frappe.db.get_value.return_value = "O1"
        frappe.db.set_value.side_effect = lambda kind, name, fields, *a, **k: stored.update(fields)
        with patch.object(orders, "verify"), patch.object(orders, "Work") as work:
            work.return_value.finish.side_effect = exc
            orders.process("R1")
        return stored

    # Spec: MUS-SPEC-14-1338B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338b)
    def test_temporary_errors_retry_with_backoff_and_log_ids_only(self):
        stored = self.run_failing(agent.ProviderError(status=503), attempts=2)
        self.assertEqual((stored["phase"], stored["attempts"]), ("Retrying", 3))
        self.assertEqual(stored["next_try"], NOW + datetime.timedelta(seconds=240))
        logged = frappe.log_error.call_args.kwargs
        self.assertEqual(json.loads(logged["message"]),
                         dict(attempt=3, error="ProviderError", order="O1", rule="R1", status=503))
        self.assertEqual((logged["reference_doctype"], logged["reference_name"]), (orders.ORDER, "O1"))
        # Limited: the last allowed attempt blocks, as does a real refusal on the first try.
        self.assertEqual(self.run_failing(agent.ProviderError(status=503), attempts=orders.RETRY_LIMIT - 1)["phase"],
                         "Blocked")
        self.assertEqual(self.run_failing(agent.ProviderError(status=401))["phase"], "Blocked")
        self.assertEqual(self.run_failing(ValueError("Independent review requested changes"))["phase"], "Blocked")
        # A spent background allowance waits for the next budget day and uses no retry.
        with patch.object(budget, "next_day", return_value=NOW + datetime.timedelta(hours=14)):
            stored = self.run_failing(budget.Exhausted("Background work paused", budget.BACKGROUND), attempts=1)
        self.assertEqual((stored["phase"], stored["next_try"]), ("Retrying", NOW + datetime.timedelta(hours=14)))
        self.assertNotIn("attempts", stored)

    def test_awaiting_approval_is_not_reprocessed(self):
        doc = Doc(name="O1", rule="R1", phase=orders.AWAITING, journal="{}")
        frappe.get_doc.side_effect = lambda kind, name=None, **k: rule() if kind == orders.RULE else doc
        frappe.db.get_value.return_value = "O1"
        with patch.object(orders, "verify"), patch.object(orders, "Work") as work:
            orders.process("R1")
        work.assert_not_called()

    # Spec: MUS-SPEC-14-1338C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338c)
    def test_model_review_then_a_person_before_merge(self):
        work = orders.Work.__new__(orders.Work)
        work.rule = rule()
        work.state = dict(head=HEAD, pr=7, pr_url="https://github.com/acme/tool/pull/7")
        events = []
        work.event = lambda stage, body, *a, **k: events.append((stage, body))
        work.save = MagicMock()
        with self.assertRaises(delivery.AwaitingApproval):
            work.request_approval()
        ask = work.state["approval"]
        self.assertEqual((ask["decision"], ask["head"]), ("pending", HEAD))
        self.assertEqual(events[0][0], orders.AWAITING)
        self.assertIn("https://github.com/acme/tool/pull/7", events[0][1])
        # Asked once per head: a rerun keeps the same request.
        with self.assertRaises(delivery.AwaitingApproval):
            work.request_approval()
        self.assertEqual((len(events), work.state["approval"]["id"]), (1, ask["id"]))


class Gate(unittest.TestCase):
    def repo(self, auto=()):
        frappe.reset_mock()
        frappe.get_single.return_value = Row(auto_merge_rules=[Row(rule=name) for name in auto])
        calls = []
        pr = dict(number=7, html_url="https://github.com/acme/tool/pull/7", merged=False, merge_commit_sha=None,
                  head=dict(sha=HEAD), base=dict(sha="b" * 40, ref="main"))

        def api(suffix="", method="GET", **payload):
            calls.append((method, suffix))
            if suffix.endswith("/merge"):
                pr.update(merged=True, merge_commit_sha="c" * 40)
                return dict(merged=True)
            if suffix.startswith("/pulls/"):
                return pr
            if suffix.startswith("/git/matching-refs/heads/"):
                return [dict(object=dict(sha=HEAD))]
            if suffix.startswith("/contents/"):
                import base64
                return dict(content=base64.b64encode(b"x\n").decode())
            if suffix == "/git/ref/heads/main":
                return dict(object=dict(sha="b" * 40 if not pr["merged"] else "c" * 40))
            if suffix.startswith("/git/commits/"):
                return dict(tree=dict(sha="t" * 40))
            if suffix.startswith("/releases"):
                return [] if method == "GET" and "per_page" in suffix else dict(id=1, draft=False, tag_name="v1.0.0",
                                                                                html_url="https://github.com/acme/tool/releases/1")
            if suffix.startswith("/git/ref/tags/"):
                return dict(object=dict(sha="c" * 40))
            return {}
        repo = delivery.Repository.__new__(delivery.Repository)
        repo.rule, repo.name, repo.api, repo.verify = rule(), "acme/tool", api, MagicMock()
        state = dict(base="b" * 40, event="O1" * 9, files={"index.mjs": "x\n", "index.test.mjs": "x\n"}, head=HEAD,
                     built_tree="t" * 40, pr=7, pr_url=pr["html_url"], review="APPROVE tests cover it", tests=6,
                     passed=True, title="Module", task="T-1")
        return repo, state, calls

    # Spec: MUS-SPEC-14-1338C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338c)
    def test_no_merge_without_a_person_by_default(self):
        repo, state, calls = self.repo()
        with self.assertRaises(delivery.AwaitingApproval):
            repo.publish(state, MagicMock())
        self.assertNotIn("PUT", [m for m, _ in calls])
        # Approval from someone else, or for an older head, does not count.
        for approval in (dict(decision="approved", by="other@example.test", head=HEAD),
                         dict(decision="approved", by="maya@example.test", head="d" * 40),
                         dict(decision="declined", by="maya@example.test", head=HEAD)):
            repo, state, calls = self.repo()
            state["approval"] = approval
            with self.assertRaises(delivery.AwaitingApproval):
                repo.publish(state, MagicMock())
            self.assertNotIn("PUT", [m for m, _ in calls])
        # The model review stays the first gate even with a person's approval.
        repo, state, calls = self.repo()
        state.update(review="RETURN missing tests", approval=dict(decision="approved", by="maya@example.test", head=HEAD))
        with self.assertRaises(PermissionError):
            repo.publish(state, MagicMock())
        self.assertNotIn("PUT", [m for m, _ in calls])

    def test_owner_approval_or_admin_opt_out_merges(self):
        repo, state, calls = self.repo()
        state["approval"] = dict(decision="approved", by="maya@example.test", head=HEAD)
        repo.publish(state, MagicMock())
        self.assertIn(("PUT", "/pulls/7/merge"), calls)
        repo, state, calls = self.repo(auto=("R1",))
        repo.publish(state, MagicMock())
        self.assertIn(("PUT", "/pulls/7/merge"), calls)
        repo, state, calls = self.repo(auto=("R9",))
        with self.assertRaises(delivery.AwaitingApproval):
            repo.publish(state, MagicMock())


class InboxCard(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.throw.side_effect = _throw
        frappe.session.user = "maya@example.test"
        frappe.utils.now_datetime.return_value = NOW
        frappe.utils.get_datetime.side_effect = lambda value: value
        self.state = dict(head=HEAD, pr=7, pr_url="https://github.com/acme/tool/pull/7", tests=6,
                          review="APPROVE the tests cover it",
                          approval=dict(id="3f2d9c1e-8a44-4f0e-9b6a-0c1d2e3f4a5b", head=HEAD, decision="pending",
                                        requested="2027-01-02 09:58:00"))
        self.doc = Doc(name="O1", rule="R1", task="T-1", journal=json.dumps(self.state))
        frappe.get_all.return_value = ["O1"]
        frappe.get_doc.side_effect = lambda kind, name=None, **k: rule() if kind == merge_approvals.RULE else self.doc
        self.row = Row(name="north", allow_inbox=1)
        p = patch.object(merge_approvals.api, "workspaces", return_value=[self.row])
        p.start()
        self.addCleanup(p.stop)

    # Spec: MUS-SPEC-14-1338D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338d)
    def test_owner_sees_the_card_and_decides(self):
        (card,) = merge_approvals.approvals("maya@example.test", "north")
        self.assertEqual((card["tool"], card["title"], card["status"]),
                         (merge_approvals.MERGE_TOOL, "Merge pull request #7 into main", "pending"))
        self.assertEqual(json.loads(card["details"])["pull_request"], "https://github.com/acme/tool/pull/7")
        for user in ("Administrator", "other@example.test"):
            frappe.session.user = user
            self.assertEqual(merge_approvals.approvals(user, "north"), [])
        frappe.session.user = "maya@example.test"
        stored = {}
        with patch.object(orders, "_store", side_effect=lambda doc, **f: stored.update(f)), \
                patch.object(orders, "_post") as post, patch.object(orders, "enqueue") as enqueue:
            receipt = merge_approvals.decide("maya@example.test", "north", card["request_id"], True)
        self.assertEqual((receipt["status"], stored["phase"]), ("applied", "Approved"))
        saved = json.loads(stored["journal"])["approval"]
        self.assertEqual((saved["decision"], saved["by"], saved["head"]), ("approved", "maya@example.test", HEAD))
        self.assertTrue(delivery.merge_permitted(rule(), json.loads(stored["journal"])))
        enqueue.assert_called_once_with("R1")
        self.assertIn("will be merged", post.call_args.args[2])

    def test_decline_stops_without_merging(self):
        stored = {}
        with patch.object(orders, "_store", side_effect=lambda doc, **f: stored.update(f)), \
                patch.object(orders, "_post"), patch.object(orders, "enqueue") as enqueue:
            receipt = merge_approvals.decide("maya@example.test", "north", self.state["approval"]["id"], False)
        self.assertEqual((receipt["status"], stored["phase"]), ("denied", "Stopped"))
        self.assertFalse(delivery.merge_permitted(rule(), json.loads(stored["journal"])))
        enqueue.assert_not_called()
        with self.assertRaises(PermissionError):
            merge_approvals.decide("maya@example.test", "north", "00000000-0000-4000-8000-000000000000", True)


if __name__ == "__main__":
    unittest.main()
