"""Inbox origins for event-watch rows and meaningful Mattermost reply previews."""
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
frappe = sys.modules["frappe"] = MagicMock()
for name in ("api", "policy", "records", "task_wake", "event_watch"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import inbox

PREAMBLE = "Mattermost @Muster request from Asha: "


class Row(dict):
    __getattr__ = dict.get


def message(conversation, body="Result", name="M1"):
    return dict(name=name, creation="2026-12-27 10:00:00", author="Asha <asha@test.invalid>", body=body,
                request_key="", orders_used="", revisions_used="", record_id="", record_type="",
                document_id="", conversation=conversation)


class InboxOrigins(unittest.TestCase):
    def setUp(self):
        self.row = Row(name="WS", allow_mattermost_mentions=1)
        inbox.api.agent_available.return_value = True
        inbox.task_wake.CONVERSATION = "task-wake"
        inbox.policy.request_key.side_effect = lambda *parts: repr(parts)
        self.visible = sys.modules["muster_enterprise.event_watch"].visible
        self.visible.reset_mock(return_value=True, side_effect=True)
        self.visible.return_value = True

    def rows(self, *messages, row=None):
        frappe.get_all.reset_mock(return_value=True, side_effect=True)
        frappe.get_all.side_effect = lambda doctype, **_: list(messages) if doctype == "Muster Message" else []
        return list(inbox._replies(Row(site_id="S"), "me@test.invalid", row or self.row, lambda *_: None))

    def test_event_watch_origins_keep_sanitised_sender(self):
        rows = self.rows(message("event-gmail:abc", name="G"), message("event-gchat:abc", name="C"),
                         message("event-whatsapp:abc", name="W"), message("event-other:abc", name="O"))
        self.assertEqual([r["origin"] for r in rows], ["Gmail", "Google Chat", "WhatsApp", "Agent reply"])
        self.assertEqual({r["sender"] for r in rows}, {"Asha"})
        calls = {c.args[0]: c.kwargs["filters"] for c in frappe.get_all.call_args_list}
        self.assertEqual(set(calls), {"Muster Message", "Muster Chat"})
        self.assertEqual(calls["Muster Message"],
                         {"owner": "me@test.invalid", "workspace": "WS", "visibility": "Agent", "author": ["is", "set"]})
        self.assertEqual((calls["Muster Chat"]["owner"], calls["Muster Chat"]["workspace"]), ("me@test.invalid", "WS"))

    def test_hidden_event_watch_rows_stay_hidden(self):
        self.visible.return_value = False
        self.assertEqual(self.rows(message("event-gmail:abc")), [])

    def test_mattermost_reply_shows_result_without_preamble(self):
        reply = "  The pour is\n confirmed " + "x" * 300
        for outcome in ("replied in the thread as Muster.", "replied in the thread."):
            row = self.rows(message(inbox.MATTERMOST_MENTION, PREAMBLE + outcome + "\n\n" + reply))[0]
            self.assertEqual(row["origin"], "Mattermost mention")
            self.assertEqual(row["title"], "Mattermost mention")
            self.assertTrue(row["detail"].startswith("The pour is confirmed x"))
            self.assertNotIn("Mattermost @Muster", row["detail"])
            self.assertEqual(len(row["detail"]), 240)

    def test_mattermost_without_result_keeps_status(self):
        body = PREAMBLE + "replied in the thread as Muster."
        self.assertEqual(self.rows(message(inbox.MATTERMOST_MENTION, body))[0]["detail"], body)
        denied = PREAMBLE + "denied: no access."
        self.assertEqual(self.rows(message(inbox.MATTERMOST_MENTION, denied))[0]["detail"], denied)

    def test_mattermost_rows_respect_opt_in(self):
        rows = self.rows(message(inbox.MATTERMOST_MENTION, PREAMBLE + "replied in the thread.\n\nHi"),
                         row=Row(name="WS", allow_mattermost_mentions=0))
        self.assertEqual(rows, [])


class QueuedJobSteps(unittest.TestCase):
    USER, CONV = "me@test.invalid", "11111111-2222-4333-8444-555555555555"

    def setUp(self):
        inbox.api.agent_available.return_value = True
        inbox.policy.request_key.side_effect = lambda *parts: repr(parts)
        sys.modules["muster_enterprise.event_watch"].visible.return_value = True
        frappe.db.table_exists = Mock(return_value=True)
        self.queue = [dict(name="Q1", conversation=self.CONV)]
        self.thread = repr(("S", self.USER, "WS", "Chat", self.CONV))

    def step(self, state, body, name, queue="Q1", conversation=None):
        row = message(conversation or self.thread, body, name)
        row["request_key"] = repr(("S", self.USER, "WS", "InboxTaskProgress", [queue, state, body]))
        return row

    def rows(self, *messages):
        frappe.get_all.reset_mock(return_value=True, side_effect=True)

        def get_all(doctype, **kwargs):
            if doctype == "Muster Message":
                return list(messages)
            if doctype == inbox.QUEUE:
                if isinstance(self.queue, Exception):
                    raise self.queue
                return self.queue
            return []
        frappe.get_all.side_effect = get_all
        return list(inbox._replies(Row(site_id="S"), self.USER, Row(name="WS"), lambda *_: None))

    def job(self):
        steps = [("review", "Ready for review\n\nDone", "F")]
        steps += [("running", "Step %d" % n, "R%d" % n) for n in range(6, 0, -1)]
        kickoff = message(self.thread, "Task T1: Follow up\nAssigned to Agent.", "K")
        kickoff["request_key"] = "Q1"
        return [self.step(*step) for step in steps] + [kickoff]

    def test_only_final_notice_and_original_alert_surface(self):
        rows = self.rows(*self.job(), message("event-gmail:abc", name="G"))
        self.assertEqual([r["detail"] for r in rows], ["Ready for review Done", "Result"])
        self.assertEqual([r["origin"] for r in rows], ["Agent reply", "Gmail"])
        queue_calls = [c for c in frappe.get_all.call_args_list if c.args[0] == inbox.QUEUE]
        self.assertEqual(len(queue_calls), 1)
        self.assertEqual(queue_calls[0].kwargs["filters"], {"employee": self.USER, "workspace": "WS"})

    def test_only_newest_final_notice_per_job(self):
        rows = self.rows(self.step("review", "Second review", "F2"), self.step("failed", "First", "F1"))
        self.assertEqual([r["detail"] for r in rows], ["Second review"])

    def test_text_alone_never_hides(self):
        forged = message(self.thread, "Step 1", "X")
        forged["request_key"] = "forged"
        kickoff = message(self.thread, "Task T1: Follow up", "K")
        kickoff["request_key"] = "Q2"
        self.assertEqual([r["detail"] for r in self.rows(forged, kickoff)], ["Step 1", "Task T1: Follow up"])

    def test_other_owner_or_workspace_queue_does_not_hide(self):
        other = self.step("running", "Step 1", "O", conversation=repr(("S", "other@test.invalid", "WS", "Chat", self.CONV)))
        wrong = self.step("running", "Step 2", "Q", queue="Q2")
        self.assertEqual([r["detail"] for r in self.rows(other, wrong)], ["Step 1", "Step 2"])

    # Spec: MUS-SPEC-13-1339G
    def test_missing_queue_fails_safely(self):
        frappe.db.table_exists = Mock(return_value=False)
        self.assertEqual(len(self.rows(*self.job())), 8)
        self.assertFalse([c for c in frappe.get_all.call_args_list if c.args[0] == inbox.QUEUE])
        # A bench whose frappe.db has no table_exists: the queue read must not raise. Order history is not under test
        # here. It asks table_exists directly (every supported Frappe has it), so it reports no work orders for this step.
        del frappe.db.table_exists
        with patch("muster_enterprise.order_history.index", return_value={}):
            self.assertEqual(len(self.rows(*self.job())), 8)
        frappe.db.table_exists = Mock(return_value=True)
        self.queue = RuntimeError("old bench")
        self.assertEqual(len(self.rows(*self.job())), 8)


if __name__ == "__main__":
    unittest.main()
