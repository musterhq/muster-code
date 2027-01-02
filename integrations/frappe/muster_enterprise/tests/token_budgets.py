"""Token and cost budgets (#1338): reserve, settle, two allowances, cost, the lock and the migration. Offline."""
import datetime
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
for name in ("frappe.utils", "frappe.utils.password", "frappe.model", "frappe.model.workflow"):
    sys.modules[name] = MagicMock()
from muster_enterprise import agent, always_on, budget
from muster_enterprise.patches import token_budgets
import budget_fixture

USER, WS, DAY = "maya@example.test", "north", "2027-01-02"
PRICED = {"model": "m-large"}


class Budgets(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.utils.today.return_value = DAY
        frappe.utils.add_days.side_effect = lambda day, n: "2027-01-03"
        frappe.utils.get_datetime.side_effect = lambda value: datetime.datetime.fromisoformat(str(value))
        frappe.db.get_default.return_value = "INR"
        frappe.db.get_value.side_effect = lambda doctype, name, field, *a, **k: "₹" if doctype == "Currency" else None
        self.site = Row(site_id="harbour", models=[Row(model="m-large", input_price_per_million=100.0,
                                                       output_price_per_million=400.0)],
                        daily_chat_allowance=0, daily_background_allowance=0, workspace_monthly_cap=0)
        frappe.get_single.return_value = self.site
        self.row = Row(name=WS, daily_budget=10_000)
        self.ledger = budget_fixture.stub(self, budget)
        self.checks = []

        def used(user, workspace, lane="Chat"):
            self.checks.append(list(self.ledger.locks))
            return sum(e["tokens"] for e in self.ledger.entries.values()
                       if (e["employee"], e["workspace"], e["lane"]) == (user, workspace, lane))
        patcher = patch.object(agent, "consumed_units", side_effect=used)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.paid = {"Chat": 0.0, "Background": 0.0}
        self.month = 0.0
        for name, fn in (("spent", lambda user, lane, day=None: self.paid[lane]),
                         ("month_spent", lambda workspace, month=None: self.month)):
            p = patch.object(budget, name, side_effect=fn)
            p.start()
            self.addCleanup(p.stop)

    def reserve(self, lane=budget.CHAT, prompt=148, output=512, config=None, **kw):
        return budget.reserve(USER, self.row, lane, config or {"model": "unpriced"}, prompt, output, **kw)

    # Spec: MUS-SPEC-17-1338A (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338a)
    def test_reserve_then_settle_to_reported_usage(self):
        self.assertEqual(budget.tokens("abc" * 100), 100 + budget.ENVELOPE)
        self.assertEqual(budget.tokens("₹"), 1 + budget.ENVELOPE)  # three UTF-8 bytes, one token bound
        ticket = self.reserve()
        entry = self.ledger.entries[ticket.name]
        self.assertEqual((entry["state"], entry["tokens"], entry["lane"], entry["day"], entry["month"]),
                         ("Reserved", 660, "Chat", DAY, "2027-01"))
        self.assertEqual(budget.settle(ticket, {"prompt": 120, "total": 170}), 170)
        self.assertEqual((entry["state"], entry["input_tokens"], entry["output_tokens"], entry["tokens"]),
                         ("Settled", 120, 50, 170))
        # A missing or implausible report keeps the reservation; an HTTP refusal releases it.
        for usage in (None, {}, {"prompt": 0, "total": 5}, {"prompt": 10, "total": 600},
                      {"prompt": 148 * 3 + 1, "total": 148 * 3 + 2}, {"prompt": 1.0, "total": 2}):
            with self.subTest(usage=usage):
                self.assertEqual(budget.settle(self.reserve(), usage), 660)
        released = self.reserve()
        self.assertEqual(budget.settle(released, None, spent_call=False), 0)
        self.assertEqual(self.ledger.entries[released.name]["state"], "Released")

    # Spec: MUS-SPEC-17-1338B (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338b)
    def test_chat_and_background_are_separate_daily_allowances(self):
        self.row.daily_budget = 1000
        self.reserve(output=500)
        small = self.reserve(output=512, minimum=32)
        self.assertEqual(small.limit, 1000 - 648 - 148)  # the completion shrinks to what is left
        with self.assertRaises(budget.Exhausted) as refused:
            self.reserve(output=512, minimum=32)
        self.assertEqual(refused.exception.message, "You've used 1,000 of your 1,000 daily chat tokens. "
                                                    "Try a shorter request or wait until tomorrow.")
        # Background work still has its own pool, and never spends the chat allowance.
        self.assertEqual(self.reserve(budget.BACKGROUND, output=800).limit, 800)
        with self.assertRaises(budget.Exhausted) as paused:
            self.reserve(budget.BACKGROUND, output=800)
        self.assertEqual(paused.exception.message,
                         "Background work paused until tomorrow: today's allowance is used.")
        self.assertEqual(paused.exception.lane, budget.BACKGROUND)

    # Spec: MUS-SPEC-17-1338C (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338c)
    def test_cost_per_model_and_money_allowances(self):
        rate = budget.price(PRICED, self.site)
        self.assertEqual(rate, (100.0, 400.0))
        self.assertEqual(budget.cost(rate, 1_000_000, 0), 100.0)
        self.assertEqual(budget.cost(rate, 1200, 300), round((1200 * 100 + 300 * 400) / 1e6, 6))
        self.assertEqual(budget.price({"model": "x", "input_price_per_million": "1.5",
                                       "output_price_per_million": 2}, self.site), (1.5, 2.0))
        for config in ({"model": "unpriced"}, {"model": "x", "input_price_per_million": -1,
                                               "output_price_per_million": 2}, None):
            self.assertIsNone(budget.price(config, self.site))
        ticket = self.reserve(config=PRICED, prompt=1000)
        entry = self.ledger.entries[ticket.name]
        self.assertEqual((entry["priced"], entry["cost"]), (1, budget.cost(rate, 1000, 512)))
        budget.settle(ticket, {"prompt": 900, "total": 1000})
        self.assertEqual(entry["cost"], budget.cost(rate, 900, 100))
        # ₹420 spent of ₹500: this call's prompt alone would cost more than what is left.
        self.site.daily_chat_allowance, self.paid["Chat"] = 500, 420
        with self.assertRaises(budget.Exhausted) as refused:
            self.reserve(config=PRICED, prompt=900_000)
        self.assertEqual(refused.exception.message, "You've used ₹420 of your ₹500 daily chat allowance. "
                                                    "Try a shorter request or wait until tomorrow.")
        self.assertEqual(budget.money(1250.5, "INR"), "₹1,250.50")
        # Money left buys a smaller completion rather than a refusal.
        self.paid["Chat"] = 500 - (148 * 100 + 100 * 400) / 1e6
        self.assertEqual(self.reserve(config=PRICED, minimum=32).limit, 100)
        # An unpriced model counts tokens only; its cost is unknown, not zero-limited.
        self.assertEqual(self.ledger.entries[self.reserve().name]["priced"], 0)
        self.site.daily_background_allowance, self.paid["Background"] = 50, 50
        with self.assertRaises(budget.Exhausted) as paused:
            self.reserve(budget.BACKGROUND, config=PRICED)
        self.assertIn("Background work paused until tomorrow", paused.exception.message)

    # Spec: MUS-SPEC-17-1338C (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338c)
    def test_workspace_monthly_cap(self):
        self.site.workspace_monthly_cap, self.month = 10_000, 9_999.99
        with self.assertRaises(budget.Exhausted) as refused:
            self.reserve(config=PRICED, prompt=1000)
        self.assertEqual(refused.exception.scope, "month")
        self.assertIn("This workspace has used ₹9,999.99 of its ₹10,000 monthly allowance", refused.exception.message)
        with self.assertRaises(budget.Exhausted) as paused:
            self.reserve(budget.BACKGROUND, config=PRICED, prompt=1000)
        self.assertIn("until next month", paused.exception.message)

    # Spec: MUS-SPEC-17-1338D (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338d)
    def test_every_check_runs_inside_the_budget_lock(self):
        chat_key = budget.key("harbour", USER, WS)
        self.reserve()
        self.assertEqual(self.checks[-1][:3], [chat_key,
                                               budget.policy.request_key("harbour", USER, "", "Agent", "budget-person"),
                                               budget.policy.request_key("harbour", "", WS, "Agent", "budget-month")])
        # A turn that already holds the person's lock reserves inside it without taking it twice.
        self.ledger.locks.clear()
        with budget.hold("harbour", USER, WS):
            ticket = self.reserve()
        self.assertEqual(self.ledger.locks.count(chat_key), 1)
        self.assertEqual(budget._names(), {})
        # Serialised by the lock, a second job sees the first job's reservation and cannot overspend.
        self.row.daily_budget = ticket.reserved * 3
        self.reserve()
        with self.assertRaises(budget.Exhausted):
            self.reserve()

    # Spec: MUS-SPEC-17-1338D (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338d)
    def test_display_counter_keeps_tokens_and_adds_money(self):
        self.reserve()
        self.assertEqual(budget.status(USER, self.row, budget.CHAT, self.site), dict(used=660, limit=10_000, day=DAY))
        self.site.daily_chat_allowance, self.paid["Chat"] = 500, 420.004
        self.assertEqual(budget.status(USER, self.row, budget.CHAT, self.site),
                         dict(used=660, limit=10_000, day=DAY, spent=420.0, allowance=500.0, currency="INR"))

    def test_provider_errors_are_sorted_for_retry(self):
        for status, transient in ((429, True), (500, True), (503, True), (400, False), (401, False), (403, False)):
            error = agent.ProviderError(status=status)
            self.assertEqual((error.transient, error.refused), (transient, True))
            self.assertIsInstance(error, ValueError)
        failure = type("_Failure", (Exception,), {})
        self.assertEqual(agent.provider_error(failure("HTTP 502")).status, 502)
        self.assertTrue(agent.provider_error(failure("response timeout")).transient)
        self.assertTrue(agent.provider_error(TimeoutError()).transient)
        self.assertFalse(agent.provider_error(ValueError("route revoked")).transient)
        self.assertFalse(agent.provider_error(TimeoutError()).refused)


class Residents(unittest.TestCase):
    # Spec: MUS-SPEC-17-1338E (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338e)
    def test_spent_background_allowance_defers_to_next_day_and_tells_the_owner(self):
        frappe.reset_mock()
        frappe.utils.today.return_value = DAY
        frappe.utils.add_days.side_effect = lambda day, n: "2027-01-03"
        frappe.utils.get_datetime.side_effect = lambda value: datetime.datetime.fromisoformat(str(value))
        due = datetime.datetime(2027, 1, 2, 16, 0)
        frappe.utils.now_datetime.return_value = due
        ref = Row(owner=USER, site_id="harbour", workspace=WS, next_check=due)
        frappe.db.get_value.side_effect = lambda doctype, filters, fields=None, **k: (
            ref if fields and isinstance(fields, list) else "Scout")
        frappe.db.exists.return_value = None
        refusal = budget.Exhausted("Background work paused until tomorrow: today's allowance is used.",
                                   budget.BACKGROUND)
        with patch.object(always_on, "_execute", side_effect=refusal), \
                patch.object(always_on.api, "_insert") as insert:
            always_on.run("R1")
        update = frappe.db.set_value.call_args
        self.assertEqual(update.args[2], {"next_check": datetime.datetime(2027, 1, 3)})
        self.assertNotIn("paused", str(frappe.db.set_value.call_args_list))
        self.assertEqual(insert.call_args.args[:5],
                         (WS, "Agent", "Scout · Background work paused until tomorrow: today's allowance is used.",
                          always_on.policy.request_key("harbour", USER, WS, "Resident", ["R1", "budget", DAY]),
                          "Scout"))
        # One notice a day: a second deferral the same day writes no new message.
        frappe.db.exists.return_value = "seen"
        with patch.object(always_on, "_execute", side_effect=refusal), \
                patch.object(always_on.api, "_insert") as again:
            always_on.run("R1")
        again.assert_not_called()


class Migration(unittest.TestCase):
    # Spec: MUS-SPEC-17-1338F (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338f)
    def test_legacy_rows_stay_readable_and_today_carries_over(self):
        frappe.reset_mock()
        frappe.utils.today.return_value = DAY
        frappe.db.exists.return_value = None
        frappe.db.table_exists.return_value = True
        rows = {"Muster Message": [dict(owner=USER, workspace=WS, units=1200), dict(owner=USER, workspace=WS, units=300)],
                "Muster Resident Turn": [dict(owner=USER, workspace=WS, units=500)],
                "Muster Native Run": [dict(owner="ravi@example.test", workspace=WS, units=2048)]}
        frappe.get_all.side_effect = lambda kind, **kw: rows.get(kind, [])
        inserted = []
        frappe.get_doc.side_effect = lambda data: inserted.append(data) or MagicMock()
        token_budgets.execute()
        self.assertEqual([(d["employee"], d["tokens"], d["lane"], d["state"], d["cost"]) for d in inserted],
                         [(USER, 2000, "Chat", "Legacy", 0), ("ravi@example.test", 2048, "Chat", "Legacy", 0)])
        frappe.db.set_value.assert_not_called()  # old rows are never rewritten
        message = [c for c in frappe.get_all.call_args_list if c.args[0] == "Muster Message"][0]
        self.assertEqual(message.kwargs["filters"]["visibility"], ["in", ["Agent", "Team"]])
        # The documented ratio is one legacy unit per token; a different ratio converts every stored limit.
        self.assertEqual((token_budgets.convert(None), token_budgets.convert(4000)), (None, 4000))
        with patch.object(budget, "LEGACY_UNITS_PER_TOKEN", 3):
            self.assertEqual(token_budgets.convert(10), 4)
        # Running again the same day changes nothing.
        inserted.clear()
        frappe.db.exists.return_value = "B1"
        token_budgets.execute()
        self.assertEqual(inserted, [])


if __name__ == "__main__":
    unittest.main()
