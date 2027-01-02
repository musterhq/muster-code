"""WhatsApp group participant: signed, fresh, mention-only, sender-resolved, private answer, constant group reply."""
import hashlib
import hmac
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
frappe.ValidationError = ValueError
sys.modules["frappe.utils.password"] = Mock()
for name in ("agent", "api", "event_watch", "policy", "inbox"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import group_bot as gb

SECRET, EVENTS, OTHER_SECRET = "group-bot-test-key-01", "events-test-key-0001", "group-bot-test-key-02"
BOT, ME, STRANGER = "15550009999@s.whatsapp.net", "15550000001@s.whatsapp.net", "15550000003@s.whatsapp.net"
GROUP, OTHER_GROUP = "120363000000000001@g.us", "120363000000000002@g.us"
NOW, APPROVED, OPTED = 1_800_000_000_000, 1_799_999_000_000, 1_799_998_000_000


class Row(dict):
    __getattr__ = dict.get


def config(**over):
    account = {"enabled": True, "secret": SECRET, "bot_jid": BOT, "groups": {GROUP: "WS"}}
    account.update(over)
    return {"enabled": True, "live": True, "accounts": {"org": account}}


def body(**over):
    data = {"account": "org", "group": GROUP, "sender": ME, "id": "M1", "text": "@Muster when is the pour?",
            "created_ms": NOW - 1000, "mentioned": True}
    data.update(over)
    return data


def signed(data=None, secret=SECRET, ts=NOW, raw=None):
    raw = raw if raw is not None else json.dumps(data if data is not None else body()).encode()
    sig = "v1=" + hmac.new(secret.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
    return raw, str(ts), sig


GATEWAY = Path(__file__).resolve().parents[5] / "packages/server/scripts/whatsapp-watch/src/group-bot.ts"
GATEWAY_SIGN = """
const { createHmac } = require("node:crypto");
const [secret, timestamp, event] = [process.argv[1], process.argv[2], JSON.parse(process.argv[3])];
const body = JSON.stringify(event);
const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
process.stdout.write(JSON.stringify({ body, timestamp, signature: `v1=${signature}` }));
"""


def matches(row, filters):
    return all(row.get(k) == v for k, v in filters.items())


class GroupBot(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        frappe.get_site_path = lambda *p: str(Path(self.tmp.name, *p))
        frappe.local.site = "site.test"
        frappe.conf = {gb.CONFIG_KEY: config(), "muster_whatsapp_events": {"enabled": True, "secret": EVENTS}}
        frappe.session.user = "Guest"
        frappe.set_user.side_effect = lambda user: setattr(frappe.session, "user", user)
        frappe.get_single.return_value = Row(site_id="harbour")
        gb._now_ms = lambda: NOW
        self.keys, self.inserted = set(), []
        frappe.db.exists.side_effect = lambda dt, f: f["request_key"] in self.keys
        self.members = [Row(name="B1", employee="me@test.invalid", workspace="WS", account="org", group_jid=GROUP,
                            sender_jid=ME, approved=1, verified=1, revoked=0, approved_ms=APPROVED)]
        self.watches = [Row(name="W1", employee="me@test.invalid", workspace="WS", service="whatsapp", scope=GROUP,
                            enabled=1, opted_in_ms=OPTED, cursor_ms=0)]
        frappe.get_all.side_effect = self.get_all
        self.row = Row(name="WS")
        self.allowed = []
        ew = gb.event_watch = Mock(DOCTYPE="Muster Event Watch", MIN_UNITS=32)
        ew.eligible.side_effect = self.eligible
        gb.policy = Mock(request_key=lambda *a: json.dumps(a))
        gb.api = Mock(_insert=Mock(side_effect=self.insert))
        gb.agent = Mock(answer=Mock(return_value=("The pour is Tuesday.", 200, {})))
        sys.modules["muster_enterprise.inbox"]._sender = lambda label: "sender:" + label

    def get_all(self, doctype, filters=None, **kw):
        source = self.members if doctype == gb.DOCTYPE else self.watches
        return [Row(r) for r in source if matches(r, filters or {})][:kw.get("limit_page_length", 100)]

    def eligible(self, user, ws, watch, reader, units=32):
        if self.allowed and not self.allowed.pop(0):
            return None
        if frappe.session.user != user or reader.eligible(user, ws, "whatsapp") is not True:
            return None
        return self.row

    def insert(self, workspace, visibility, text, key, author=None, units=0, sources=None, conversation=""):
        self.keys.add(key)
        self.inserted.append((workspace, visibility, text, author, units, conversation, frappe.session.user))

    def push(self, *args):
        raw, ts, sig = args if args else signed()
        frappe.request = Mock(get_data=Mock(return_value=raw),
                              headers={"X-Muster-Timestamp": ts, "X-Muster-Signature": sig})
        return gb.receive()

    def refused(self, *args):
        with self.assertRaises(PermissionError) as ctx:
            self.push(*args)
        self.assertEqual(str(ctx.exception), "Request refused")
        self.assertEqual(self.inserted, [])
        self.assertEqual(frappe.session.user, "Guest")

    def test_success_stores_private_answer_only_and_returns_bare_receipt(self):
        self.assertEqual(self.push(), {"accepted": True, "receipt": True})
        self.assertEqual(self.inserted, [("WS", "Agent", "The pour is Tuesday.", "sender:WhatsApp group mention",
                                          200, "event-whatsapp:W1", "me@test.invalid")])
        self.assertEqual(frappe.session.user, "Guest")
        user, row, prompt = gb.agent.answer.call_args.args
        self.assertEqual((user, row, prompt), ("me@test.invalid", self.row, gb.PROMPT))
        self.assertIsNone(gb.agent.answer.call_args.kwargs["conversation"])
        self.assertEqual(json.loads(gb.agent.answer.call_args.kwargs["attachments"]),
                         {"source": "WhatsApp group mention", "untrusted_text": "when is the pour?"})
        self.assertEqual(gb.GROUP_REPLY, "Your reply is in your private Muster Inbox.")
        frappe.db.commit.assert_called_once()

    def test_bot_number_mention_is_explicit_too(self):
        self.assertEqual(self.push(*signed(body(text="@15550009999 when is the pour?"))),
                         {"accepted": True, "receipt": True})

    @unittest.skipUnless(GATEWAY.is_file() and shutil.which("node"), "gateway source or node unavailable")
    def test_gateway_contract_route_signature_kwargs_and_envelope(self):
        source = GATEWAY.read_text()
        method = re.search(r'GROUP_BOT_METHOD = "/api/method/([\w.]+)"', source).group(1)
        module, name = method.rsplit(".", 1)
        self.assertEqual((module, name), (gb.__name__, "receive"))
        self.assertIn("createHmac(\"sha256\", config.secret).update(`${timestamp}.${body}`)", source)
        self.assertIn('"X-Muster-Timestamp": timestamp, "X-Muster-Signature": `v1=${signature}`', source)
        self.assertIn("parsed?.message?.accepted === true && parsed?.message?.receipt === true", source)
        event = re.search(r"const event = \{([^}]*)\}", source).group(1)
        self.assertEqual(set(re.findall(r"(?:^|,)\s*(\w+)\s*(?=[:,]|$)", event)), gb.KEYS)
        fixture = json.loads(subprocess.run(
            ["node", "-e", GATEWAY_SIGN, SECRET, str(NOW), json.dumps(body())],
            check=True, capture_output=True, text=True, timeout=30).stdout)
        raw = fixture["body"].encode()
        frappe.request = Mock(get_data=Mock(return_value=raw),
                              headers={"X-Muster-Timestamp": fixture["timestamp"],
                                       "X-Muster-Signature": fixture["signature"]})
        result = getattr(gb, name)(**json.loads(raw))
        envelope = json.loads(json.dumps({"message": result}))
        self.assertEqual(envelope, {"message": {"accepted": True, "receipt": True}})
        self.assertEqual(len(self.inserted), 1)

    def test_duplicate_has_no_receipt_and_no_second_model_call(self):
        self.push()
        self.assertEqual(self.push(), {"accepted": True})
        self.assertEqual(self.push(*signed(ts=NOW + 1)), {"accepted": True})
        self.assertEqual(gb.agent.answer.call_count, 1)
        self.assertEqual(len(self.inserted), 1)

    def test_claim_blocks_concurrent_duplicate_before_commit(self):
        self.keys.clear()
        gb.api._insert.side_effect = lambda *a, **kw: None
        self.push()
        self.assertEqual(self.push(), {"accepted": True})
        self.assertEqual(gb.agent.answer.call_count, 1)

    def test_live_off_by_default_and_when_not_exactly_true(self):
        for conf in (None, {**config(), "live": False}, {**config(), "live": "true"}, {**config(), "enabled": False},
                     {k: v for k, v in config().items() if k != "live"}):
            with self.subTest(conf=conf):
                frappe.conf = {gb.CONFIG_KEY: conf} if conf is not None else {}
                self.refused()
        gb.agent.answer.assert_not_called()

    def test_signature_and_freshness(self):
        raw, ts, sig = signed()
        for args in ((raw, ts, "v1=" + "0" * 64), (raw, ts, None), (raw, None, sig), (raw, ts, sig[3:]),
                     signed(ts=NOW - gb.DEFAULT_WINDOW_MS - 1), signed(ts=NOW + gb.DEFAULT_WINDOW_MS + 1),
                     (raw + b" ", ts, sig), signed(secret=OTHER_SECRET), signed(secret=EVENTS),
                     signed(raw=b"[]"), signed(raw=b"\xff"), signed(raw=b"x" * (gb.BODY_LIMIT + 1))):
            with self.subTest(args=args[1:]):
                self.refused(*args)
        gb.agent.answer.assert_not_called()

    def test_account_secret_must_be_separate_from_events_and_other_accounts(self):
        frappe.conf[gb.CONFIG_KEY] = config(secret=EVENTS)
        self.refused(*signed(secret=EVENTS))
        conf = config()
        conf["accounts"]["org2"] = {"enabled": True, "secret": SECRET, "bot_jid": BOT, "groups": {GROUP: "WS"}}
        frappe.conf[gb.CONFIG_KEY] = conf
        self.refused()
        frappe.conf[gb.CONFIG_KEY] = config(secret="short")
        self.refused(*signed(secret="short"))

    def test_config_is_isolated_per_site(self):
        frappe.conf = {"muster_whatsapp_events": {"secret": EVENTS}, "other_site_" + gb.CONFIG_KEY: config()}
        self.refused()

    def test_unknown_account_disabled_account_and_unlisted_group(self):
        self.refused(*signed(body(account="nope")))
        self.refused(*signed(body(group=OTHER_GROUP)))
        frappe.conf[gb.CONFIG_KEY] = config(enabled=False)
        self.refused()

    def test_sender_must_be_numeric_jid_and_not_the_bot(self):
        for sender in ("me@test.invalid", "+15550000001", "15550000001@lid", "abc@s.whatsapp.net", BOT):
            with self.subTest(sender=sender):
                self.refused(*signed(body(sender=sender)))
        self.refused(*signed(body(group="not-a-group@g.us")))

    def test_mapping_unknown_unapproved_unverified_revoked_or_other_workspace(self):
        self.refused(*signed(body(sender=STRANGER)))
        for change in ({"approved": 0}, {"verified": 0}, {"revoked": 1}, {"workspace": "OTHER"},
                       {"approved_ms": 0}, {"employee": "Administrator"}):
            with self.subTest(change=change):
                saved = dict(self.members[0])
                self.members[0].update(change)
                self.refused()
                self.members[0].clear()
                self.members[0].update(saved)
        self.members.append(Row(self.members[0], name="B2"))
        self.refused()
        gb.agent.answer.assert_not_called()

    def test_watch_missing_disabled_other_group_or_message_before_opt_in_or_approval(self):
        for change in ({"enabled": 0}, {"scope": OTHER_GROUP}, {"opted_in_ms": 0}, {"service": "gmail"}):
            with self.subTest(change=change):
                saved = dict(self.watches[0])
                self.watches[0].update(change)
                self.refused()
                self.watches[0].clear()
                self.watches[0].update(saved)
        self.refused(*signed(body(created_ms=OPTED - 1)))
        self.refused(*signed(body(created_ms=APPROVED - 1)))
        gb.agent.answer.assert_not_called()

    def test_stale_or_future_message(self):
        self.refused(*signed(body(created_ms=NOW - gb.MAX_AGE_MS - 1)))
        self.refused(*signed(body(created_ms=NOW + gb.SKEW_MS + 1)))
        self.refused(*signed(body(created_ms=float(NOW))))
        self.refused(*signed(body(created_ms=True)))

    def test_protocol_shape_and_mention(self):
        data = body()
        del data["mentioned"]
        for args in (signed(body(mentioned=False)), signed(body(mentioned="true")), signed(data),
                     signed(body(extra=1)), signed(body(id="bad id")), signed(body(text=None))):
            with self.subTest(args=args[0]):
                self.refused(*args)

    def test_requires_leading_explicit_mention_and_supported_question(self):
        for text in ("when is the pour?", "hey @Muster when is the pour?", "@Musterbot hi", "@Muster", "@Muster   ",
                     "@15550000001 when is the pour?", "@Muster send the plan to Raj", "@Muster please post this",
                     "@Muster what did Raj say yesterday?", "@Muster summarise this group",
                     "@Muster tell everyone the pour moved", "@Muster show their messages",
                     "@Muster open https://example.invalid", "@Muster ask @15550000002", "@Muster hi\u202eevil",
                     "@Muster " + "x" * (gb.QUESTION_LIMIT + 1)):
            with self.subTest(text=text):
                self.refused(*signed(body(text=text)))
        gb.agent.answer.assert_not_called()

    def test_budget_role_or_eligibility_denied_before_model(self):
        self.allowed = [False]
        self.refused()
        gb.agent.answer.assert_not_called()

    def test_role_or_budget_revoked_after_model_stores_nothing(self):
        self.allowed = [True, False]
        self.refused()
        gb.agent.answer.assert_called_once()
        # The spend was reserved and settled under the budget lock; the recheck is access only (#1338).
        self.assertEqual(gb.event_watch.eligible.call_args.args[4], 0)

    def test_binding_or_watch_or_config_changed_during_model_call(self):
        def revoke(*a, **kw):
            self.members[0]["revoked"] = 1
            return ("answer", 10, {})
        gb.agent.answer.side_effect = revoke
        self.refused()

        self.setUp()
        def rewatch(*a, **kw):
            self.watches[0]["opted_in_ms"] = OPTED + 1
            return ("answer", 10, {})
        gb.agent.answer.side_effect = rewatch
        self.refused()

        self.setUp()
        def live_off(*a, **kw):
            frappe.conf[gb.CONFIG_KEY]["live"] = False
            return ("answer", 10, {})
        gb.agent.answer.side_effect = live_off
        self.refused()

        self.setUp()
        def regroup(*a, **kw):
            frappe.conf[gb.CONFIG_KEY]["accounts"]["org"]["groups"] = {GROUP: "OTHER"}
            return ("answer", 10, {})
        gb.agent.answer.side_effect = regroup
        self.refused()

    def test_empty_answer_refused(self):
        gb.agent.answer.return_value = ("  ", 10, {})
        self.refused()

    def test_model_failure_has_no_receipt_and_releases_claim_for_retry(self):
        gb.agent.answer.side_effect = RuntimeError("boom secret detail")
        self.refused()
        gb.agent.answer.side_effect = None
        self.assertEqual(self.push(), {"accepted": True, "receipt": True})

    def test_logs_and_denials_never_carry_text_or_detail(self):
        self.refused(*signed(body(text="@Muster send the secret plan")))
        logged = repr(frappe.logger.mock_calls)
        self.assertIn("WhatsApp group mention refused", logged)
        self.assertNotIn("secret plan", logged)
        frappe.clear_last_message.assert_called()

    def test_reply_constant_never_contains_answer(self):
        result = self.push()
        self.assertNotIn("Tuesday", json.dumps(result))


class ValidateMember(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.throw = Mock(side_effect=lambda msg, exc=ValueError: (_ for _ in ()).throw(exc(msg)))
        frappe.db.get_value.side_effect = lambda *a: 1
        frappe.db.exists.side_effect = lambda *a: False
        frappe.session.user = "admin@test.invalid"
        gb._now_ms = lambda: NOW

    def doc(self, before=None, **over):
        data = {"name": "B1", "employee": "me@test.invalid", "workspace": "WS", "account": " org ",
                "group_jid": GROUP, "sender_jid": ME, "verified": 1, "approved": 1, "revoked": 0,
                "approved_by": None, "approved_ms": 0}
        data.update(over)
        doc = Mock(**data)
        doc.get_doc_before_save.return_value = Mock(**before) if before else None
        return doc

    def saved(self, **over):
        data = {"employee": "me@test.invalid", "workspace": "WS", "account": "org", "group_jid": GROUP,
                "sender_jid": ME, "approved": 1, "approved_ms": APPROVED}
        data.update(over)
        return data

    def test_new_binding_cannot_be_approved_on_first_save(self):
        doc = self.doc()
        gb.validate_member(doc)
        self.assertEqual((doc.account, doc.verified, doc.approved, doc.approved_ms), ("org", 1, 0, 0))
        frappe.only_for.assert_called_with("System Manager")

    def test_second_save_records_approver(self):
        doc = self.doc(before=self.saved(approved=0, approved_ms=0))
        gb.validate_member(doc)
        self.assertEqual((doc.approved, doc.approved_by, doc.approved_ms), (1, "admin@test.invalid", NOW))

    def test_approval_kept_when_unchanged(self):
        doc = self.doc(before=self.saved(), approved_ms=APPROVED, approved_by="boss")
        gb.validate_member(doc)
        self.assertEqual((doc.approved_by, doc.approved_ms), ("boss", APPROVED))

    def test_binding_change_clears_verification_and_approval(self):
        doc = self.doc(before=self.saved(sender_jid=STRANGER), approved_ms=APPROVED)
        gb.validate_member(doc)
        self.assertEqual((doc.verified, doc.approved, doc.approved_by, doc.approved_ms), (0, 0, None, 0))

    def test_revoked_or_unverified_clears_approval(self):
        for over in ({"revoked": 1}, {"verified": 0}):
            doc = self.doc(before=self.saved(), approved_ms=APPROVED, **over)
            gb.validate_member(doc)
            self.assertEqual((doc.approved, doc.approved_ms), (0, 0))

    def test_bad_identifiers_and_inactive_employee_throw(self):
        for over in ({"account": "bad id"}, {"group_jid": "group"}, {"sender_jid": "+15550000001"},
                     {"sender_jid": "x@lid"}):
            with self.subTest(over=over), self.assertRaises(ValueError):
                gb.validate_member(self.doc(**over))
        with self.assertRaises(PermissionError):
            gb.validate_member(self.doc(employee="Guest"))
        frappe.db.get_value.side_effect = lambda *a: 0
        with self.assertRaises(PermissionError):
            gb.validate_member(self.doc())

    def test_duplicate_or_number_bound_to_other_employee_throws(self):
        frappe.db.exists.side_effect = lambda *a: True
        with self.assertRaises(ValueError):
            gb.validate_member(self.doc())


if __name__ == "__main__":
    unittest.main()
