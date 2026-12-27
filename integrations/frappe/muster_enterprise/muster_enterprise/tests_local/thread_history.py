"""Private Mattermost thread history: confirmed pair only, one private chat per root, idempotent, fail closed.

Spec: ../thread_history.py module docstring (record, is_bridge, allowed, bridge_keys) and the post-confirmation
hook in ``mattermost_threads._send``. Offline only: fake Frappe, fake api, no network, no real sites or users.
"""
import hashlib
import json
import re
import sys
import uuid
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import MagicMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.PermissionError = PermissionError
password = sys.modules["frappe.utils.password"] = Mock()
for name in ("agent", "api", "policy", "inbox", "providers", "mattermost", "mattermost_inbox"):
    sys.modules["muster_enterprise." + name] = Mock()
from muster_enterprise import mattermost_threads as mt, thread_history as th

REAL_LIVE, REAL_ROUTE = th._live, th._route

USER, WS, SITE = "me@test.invalid", "WS", "site-a"
BOT, ME, OTHER = "b" * 26, "m" * 26, "o" * 26
CHAN, CHAN2, ROOT, REQ, REP = "c" * 26, "d" * 26, "r" * 26, "q" * 26, "x" * 26
SINCE, T0 = 1_799_999_000_000, 1_800_000_000_000
SECRET = "PRIVATE-PAYROLL-ROW-42"


class Row(dict):
    __getattr__ = dict.get


def route(**over):
    return dict({"employee": USER, "workspace": WS, "channel": CHAN, "mattermost_user": ME, "since_ms": SINCE}, **over)


def post(**over):
    return dict({"id": REQ, "user_id": ME, "channel_id": CHAN, "root_id": "", "create_at": T0,
                 "message": "@muster status of OPS-142 " + SECRET}, **over)


def reply(**over):
    return dict({"id": REP, "user_id": BOT, "channel_id": CHAN, "root_id": ROOT, "create_at": T0 + 4000,
                 "message": "OPS-142 is waiting on review."}, **over)


class DB:
    """In-memory Muster Chat / Muster Message tables with the few calls thread_history uses."""

    def __init__(self):
        self.tables = {"Muster Chat": {}, "Muster Message": {}}
        self.commits = 0

    def add(self, doctype, data):
        name = "%s-%d" % (doctype[7:11], len(self.tables[doctype]) + 1)
        self.tables[doctype][name] = Row(data, name=name, owner=data.get("owner") or frappe.session.user)
        return name

    def match(self, doctype, filters):
        for row in self.tables[doctype].values():
            if all((str(row.get(k) or "").startswith(v[1].rstrip("%")) if isinstance(v, list) else row.get(k) == v)
                   for k, v in filters.items()):
                yield row

    def get_value(self, doctype, filters, fields="name", as_dict=False, for_update=False):
        row = next(self.match(doctype, filters), None)
        if not row:
            return None
        if isinstance(fields, str):
            return row.get(fields)
        return Row({f: row.get(f) for f in fields})

    def set_value(self, doctype, name, values, update_modified=True):
        self.tables[doctype][name].update(values)

    def get_all(self, doctype, filters=None, fields=(), limit_page_length=None, **kw):
        return [Row({f: r.get(f) for f in fields}) for r in self.match(doctype, filters or {})]


class History(TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.session.user = USER
        self.db = DB()
        for name in ("get_value", "set_value", "get_all"):
            setattr(frappe.db, name, getattr(self.db, name))
        frappe.db.commit = Mock(side_effect=lambda: setattr(self.db, "commits", self.db.commits + 1))
        frappe.get_all = self.db.get_all
        self.site = Row(site_id=SITE)
        frappe.get_single.return_value = self.site
        password.get_encryption_key = lambda: "test-only-key"
        mt.mattermost.ID = re.compile("[a-z0-9]{26}")
        th.policy = sys.modules["muster_enterprise.policy"]
        th.policy.request_key = lambda *a: hashlib.sha256(json.dumps(a).encode()).hexdigest()
        self.data, self.route = {"enabled": True, "bot_id": BOT, "routes": [route()]}, route()
        self.workspace = Row(name=WS)
        self.ok = []
        sys.modules["muster_enterprise.mattermost_inbox"].eligible = Mock(side_effect=self.eligible)
        api = sys.modules["muster_enterprise.api"]
        api._thread = lambda site, user, ws, conv: "k" + hashlib.sha256(f"{user}|{ws}|{conv}".encode()).hexdigest()[:20]
        api._touch_chat = Mock(side_effect=self.touch)
        api._insert = Mock(side_effect=self.insert)
        api.access = Mock(side_effect=lambda ws, vis: (self.site, frappe.session.user, self.workspace))
        self.api = api
        th._route = lambda user, ws: (self.data, self.route) if user == USER and ws == WS else (None, None)
        th._live = Mock(return_value=True)
        frappe.utils.get_system_timezone = lambda: "Asia/Kolkata"
        mt._id = lambda value: isinstance(value, str) and bool(re.fullmatch("[a-z0-9]{26}", value))

    def eligible(self, site, user, ws, units):
        if self.ok and not self.ok.pop(0):
            return None
        return self.workspace if (user, ws, units) == (USER, WS, 0) else None

    def touch(self, site, user, row, conversation, thread, body, avatar):
        found = self.db.get_value("Muster Chat", dict(owner=user, workspace=row.name, site_id=site.site_id,
                                                      conversation=conversation, chat_key=thread))
        if found:
            self.db.set_value("Muster Chat", found, {"last_turn": "now"})
        else:
            self.db.add("Muster Chat", dict(owner=user, workspace=row.name, site_id=site.site_id,
                                            conversation=conversation, chat_key=thread, chat_title=body))

    def insert(self, workspace, visibility, body, key, author=None, units=0, sources=None, conversation=""):
        self.db.add("Muster Message", dict(owner=frappe.session.user, workspace=workspace, visibility=visibility,
                                           body=body, author=author, request_key=key, units=units,
                                           conversation=conversation, **(sources or {})))

    def record(self, request=None, answer=None, root=ROOT, user=USER, ws=WS):
        return th.record(user, ws, root, request or post(id=ROOT), answer or reply())

    def chats(self):
        return list(self.db.tables["Muster Chat"].values())

    def messages(self):
        return list(self.db.tables["Muster Message"].values())

    def test_conversation_is_stable_uuid4_scoped_per_site_user_workspace(self):
        one = th.conversation(SITE, USER, WS, CHAN, ROOT)
        self.assertEqual(one, th.conversation(SITE, USER, WS, CHAN, ROOT))
        self.assertEqual(uuid.UUID(one).version, 4)
        self.assertTrue(th.UUID4.fullmatch(one))
        others = {th.conversation(*a) for a in [("site-b", USER, WS, CHAN, ROOT), (SITE, "you@test.invalid", WS, CHAN, ROOT),
                                                (SITE, USER, "WS2", CHAN, ROOT), (SITE, USER, WS, CHAN, "s" * 26)]}
        self.assertEqual(len(others | {one}), 5)

    def test_confirmed_pair_written_request_then_reply_private_zero_units_original_times(self):
        self.assertTrue(self.record())
        (chat,) = self.chats()
        self.assertEqual(chat.conversation, th.conversation(SITE, USER, WS, CHAN, ROOT))
        self.assertEqual(chat.chat_key, self.api._thread(self.site, USER, WS, chat.conversation))
        self.assertEqual(chat.chat_title, "Mattermost · OPS-142")
        self.assertEqual(chat.last_turn, th._when(T0 + 4000))
        request, answer = self.messages()
        self.assertEqual([(m.author, m.visibility, m.units, m.conversation) for m in (request, answer)],
                         [(None, "Agent", 0, chat.chat_key), ("Muster", "Agent", 0, chat.chat_key)])
        self.assertEqual((request.creation, answer.creation), (th._when(T0), th._when(T0 + 4000)))
        self.assertEqual(request.sent_day, th._when(T0).date())
        self.assertNotEqual(request.request_key, answer.request_key)
        self.assertEqual(self.db.commits, 1)
        self.assertNotIn("mattermost-mention", {m.conversation for m in self.messages()})

    def test_same_root_groups_into_one_chat_and_replay_is_idempotent(self):
        self.assertTrue(self.record())
        self.assertTrue(self.record())
        self.assertEqual((len(self.chats()), len(self.messages())), (1, 2))
        self.assertTrue(self.record(post(id="n" * 26, root_id=ROOT, create_at=T0 + 9000, message="@muster thanks"),
                                    reply(id="y" * 26, create_at=T0 + 9500)))
        self.assertEqual((len(self.chats()), len(self.messages())), (1, 4))
        self.assertEqual(self.chats()[0].chat_title, "Mattermost · OPS-142")
        self.assertTrue(self.record(post(id="s" * 26), reply(root_id="s" * 26), root="s" * 26))
        self.assertEqual(len(self.chats()), 2)

    def test_title_never_contains_message_text(self):
        self.assertEqual(th._title("@muster " + SECRET), "Mattermost · Thread")
        self.assertEqual(th._title("see ab-12 and OPS-7x"), "Mattermost · Thread")
        self.assertTrue(self.record(post(id=ROOT, message="@muster " + SECRET)))
        self.assertNotIn(SECRET, self.chats()[0].chat_title)

    def test_refuses_mismatched_identity_route_or_posts(self):
        bad = [dict(user="you@test.invalid"), dict(ws="WS2"), dict(root="s" * 26),
               dict(request=post(id=ROOT, user_id=OTHER)), dict(request=post(id=ROOT, channel_id=CHAN2)),
               dict(request=post(id=ROOT, create_at=SINCE - 1)), dict(request=post(root_id="s" * 26)),
               dict(answer=reply(user_id=ME)), dict(answer=reply(channel_id=CHAN2)), dict(answer=reply(root_id="s" * 26)),
               dict(answer=reply(create_at=T0 - 1)), dict(answer=reply(create_at=None)), dict(answer=reply(id=ROOT)),
               dict(answer=reply(message=" "))]
        for case in bad:
            with self.subTest(case=case):
                self.assertFalse(self.record(**case))
        frappe.session.user = "Administrator"
        self.assertFalse(self.record())
        self.assertEqual((self.chats(), self.messages(), self.db.commits), ([], [], 0))

    def test_revoked_optin_or_live_membership_writes_nothing(self):
        self.ok = [False]
        self.assertFalse(self.record())
        self.ok = [True, False]
        self.assertFalse(self.record())
        th._live.return_value = False
        self.assertFalse(self.record())
        th._live.side_effect = RuntimeError("network")
        self.assertFalse(self.record())
        self.assertEqual((self.chats(), self.messages()), ([], []))

    def test_conflicting_existing_key_fails_closed(self):
        key = th._key(SITE, USER, WS, CHAN, ROOT, ROOT, "request")
        self.db.add("Muster Message", dict(owner="you@test.invalid", workspace=WS, request_key=key))
        self.assertFalse(self.record())
        self.assertEqual(self.db.commits, 0)

    def test_is_bridge_needs_prefix_and_keyed_uuid(self):
        self.assertTrue(self.record())
        (chat,) = self.chats()
        self.assertTrue(th.is_bridge(chat))
        self.assertFalse(th.is_bridge(Row(chat, chat_title="Payroll")))
        self.assertFalse(th.is_bridge(Row(chat, conversation=str(uuid.uuid4()))))
        self.assertFalse(th.is_bridge(Row(chat, owner="you@test.invalid")))
        self.assertFalse(th.is_bridge(Row(chat, site_id="site-b")))
        self.assertFalse(th.is_bridge(None))
        self.assertEqual(th.bridge_keys(USER, WS), {chat.chat_key})
        self.db.add("Muster Chat", dict(owner=USER, workspace=WS, site_id=SITE, conversation=str(uuid.uuid4()),
                                        chat_key="kuser", chat_title="Mattermost · forged"))
        self.assertEqual(th.bridge_keys(USER, WS), {chat.chat_key})

    def test_allowed_only_while_everything_still_holds(self):
        self.assertTrue(self.record())
        (chat,) = self.chats()
        self.assertTrue(th.allowed(USER, WS, chat))
        th._live.return_value = False
        self.assertFalse(th.allowed(USER, WS, chat))
        th._live.return_value = True
        self.ok = [False]
        self.assertFalse(th.allowed(USER, WS, chat))
        self.api.access.side_effect = PermissionError
        self.assertFalse(th.allowed(USER, WS, chat))
        self.api.access.side_effect = None
        self.assertFalse(th.allowed(USER, "WS2", chat))
        frappe.session.user = "you@test.invalid"
        self.assertFalse(th.allowed("you@test.invalid", WS, chat))
        frappe.session.user = USER
        self.route = route(channel=CHAN2)
        self.assertFalse(th.allowed(USER, WS, chat))
        self.route = route()
        self.messages()[1].update(units=5)
        self.assertFalse(th.allowed(USER, WS, chat))


    def test_multi_hyphen_task_id_title(self):
        self.assertEqual(th._title("@muster status of TASK-2026-00005 please"), "Mattermost · TASK-2026-00005")
        self.assertEqual(th._title("@muster OPS-142"), "Mattermost · OPS-142")
        self.assertEqual(th._title("@muster TASK-2026-00005-x"), "Mattermost · Thread")

    def test_first_meaningful_title_survives_flow_or_chatter(self):
        self.assertTrue(self.record(post(id=ROOT, message="@muster hi")))
        self.assertEqual(self.chats()[0].chat_title, "Mattermost · Thread")
        self.assertTrue(self.record(post(id="n" * 26, root_id=ROOT, create_at=T0 + 9000,
                                         message="@muster check TASK-2026-00005"), reply(id="y" * 26, create_at=T0 + 9500)))
        self.assertEqual(self.chats()[0].chat_title, "Mattermost · TASK-2026-00005")
        self.assertTrue(self.record(post(id="p" * 26, root_id=ROOT, create_at=T0 + 10000,
                                         message="@muster approve OPS-9 flow"), reply(id="z" * 26, create_at=T0 + 10500)))
        self.assertEqual(self.chats()[0].chat_title, "Mattermost · TASK-2026-00005")

    def test_when_uses_frappe_system_timezone(self):
        self.assertEqual(str(th._when(0)), "1970-01-01 05:30:00")
        frappe.utils.get_system_timezone = lambda: "UTC"
        self.assertEqual(str(th._when(1_800_000_000_000)), "2027-01-15 08:00:00")

    def test_backfill_passes_original_posts_to_live_and_rejects_custom_live(self):
        old = post(id=ROOT, create_at=SINCE + 1)
        self.assertTrue(th.record(USER, WS, ROOT, old, reply(create_at=SINCE + 2), backfill=True))
        self.assertEqual(th._live.call_args.kwargs["posts"], (ROOT, old, reply(create_at=SINCE + 2)))
        self.assertEqual(self.chats()[0].last_turn, th._when(SINCE + 2))
        self.assertFalse(th.record(USER, WS, ROOT, old, reply(), live=lambda: True, backfill=True))
        th._live.return_value = False
        self.assertFalse(th.record(USER, WS, "s" * 26, post(id="s" * 26), reply(root_id="s" * 26), backfill=True))
        self.assertFalse(th.record(USER, WS, ROOT, post(id=ROOT, create_at=SINCE - 1), reply(), backfill=True))


class Live(TestCase):
    """Grant choice and provider-verified backfill inside ``_live``; providers and Mattermost are fakes."""

    def setUp(self):
        self.providers = sys.modules["muster_enterprise.providers"]
        self.site = Row(site_id=SITE)
        self.verify = Mock()
        grant = (self.site, "https://chat.test.invalid|" + CHAN, {"Authorization": "Bearer u"}, self.verify)
        self.providers._grant = Mock(return_value=grant)
        self.providers._worker_grant = Mock(return_value=grant)
        frappe.session.user = USER
        frappe.local.request = object()
        self.data, self.route = {"bot_id": BOT}, route()
        self.posts = {ROOT: post(id=ROOT), REP: reply()}
        self.reader = Mock(post=Mock(side_effect=lambda key: dict(self.posts.get(key, {}))))
        for name, value in dict(_bot_token=Mock(return_value="bot"), _checks=Mock(return_value=Row(name=WS)),
                                _private_pair=Mock(return_value=True),
                                _id=lambda value: isinstance(value, str) and bool(re.fullmatch("[a-z0-9]{26}", value)),
                                _Client=Mock(side_effect=lambda host, h: self.reader)).items():
            patcher = patch.object(mt, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def live(self, posts=None):
        return REAL_LIVE(self.site, USER, WS, self.data, self.route, posts=posts)

    def test_interactive_request_uses_user_grant(self):
        self.assertTrue(self.live())
        self.providers._grant.assert_called_once_with(WS, "mattermost")
        self.providers._worker_grant.assert_not_called()
        mt._checks.assert_called_once()

    def test_background_uses_worker_grant(self):
        frappe.local.request = None
        self.assertTrue(self.live())
        self.providers._worker_grant.assert_called_once_with(WS)
        self.providers._grant.assert_not_called()

    def test_interactive_request_for_another_user_is_refused(self):
        frappe.session.user = "you@test.invalid"
        with self.assertRaises(PermissionError):
            self.live()
        self.providers._grant.assert_not_called()

    def test_checks_still_apply_with_either_grant(self):
        mt._checks.return_value = None
        self.assertFalse(self.live())
        mt._checks.return_value = Row(name=WS)
        mt._private_pair.return_value = False
        self.assertFalse(self.live())

    def test_backfill_requires_provider_verified_originals(self):
        clock = Mock(time=Mock(return_value=(T0 + 10_000) / 1000))
        with patch.object(th, "time", clock):
            self._backfill_requires_provider_verified_originals()

    def _backfill_requires_provider_verified_originals(self):
        self.assertTrue(self.live((ROOT, post(id=ROOT), reply())))
        self.assertEqual(self.verify.call_count, 2)
        bad = [("edited", dict(posts={ROOT: post(id=ROOT, message="@muster other"), REP: reply()})),
               ("missing reply", dict(posts={ROOT: post(id=ROOT)})),
               ("bot request", dict(posts={ROOT: post(id=ROOT, props={"from_bot": "true"}), REP: reply()},
                                    given=post(id=ROOT, props={"from_bot": "true"}))),
               ("no trigger", dict(posts={ROOT: post(id=ROOT, message="status OPS-1"), REP: reply()},
                                   given=post(id=ROOT, message="status OPS-1"))),
               ("before opt-in", dict(posts={ROOT: post(id=ROOT, create_at=SINCE), REP: reply()},
                                      given=post(id=ROOT, create_at=SINCE))),
               ("future reply", dict(posts={ROOT: post(id=ROOT), REP: reply(create_at=T0 + 70_001)},
                                     reply=reply(create_at=T0 + 70_001)))]
        for label, case in bad:
            with self.subTest(case=label):
                self.posts = case["posts"]
                self.assertFalse(self.live((ROOT, case.get("given", post(id=ROOT)), case.get("reply", reply()))))

    def test_backfill_is_never_reachable_from_workers(self):
        old = post(id="k" * 26, create_at=SINCE + 1, message="@muster do it")
        self.assertFalse(mt._request(old, old["id"], CHAN, ME, self.route, BOT, T0 + 3_600_000))


class Hook(TestCase):
    """``_send`` mirrors only a confirmed bot post, once, with no extra POST."""

    def setUp(self):
        self.sent = []
        mt._record = Mock()
        mt.frappe = frappe
        self.bot = Row(host="https://chat.test.invalid", headers={"Authorization": "Bearer bot"})
        self.data = {"bot_id": BOT}
        self.record = th.record = Mock(return_value=True)

    def http(self, result):
        def call(method, url, headers=None, json=None, optional=False):
            self.sent.append(json)
            if isinstance(result, Exception):
                raise result
            return dict(result, **json) if isinstance(result, dict) else result
        mt.providers._http = Mock(side_effect=call)

    def send(self):
        return mt._send(self.bot, self.data, CHAN, ROOT, "claim", "sender", "Done.", 0, USER, WS, post(id=ROOT))

    def test_confirmed_post_is_recorded_after_send(self):
        self.http({"id": REP, "user_id": BOT, "create_at": T0 + 1})
        self.assertEqual(self.send(), 1)
        self.assertEqual(len(self.sent), 1)
        (args,) = self.record.call_args_list
        self.assertEqual(args.args[:4], (USER, WS, ROOT, post(id=ROOT)))
        self.assertEqual((args.args[4]["id"], args.args[4]["root_id"]), (REP, ROOT))

    def test_uncertain_or_wrong_post_is_not_recorded(self):
        for result in (RuntimeError("timeout"), {"user_id": ME}, None):
            with self.subTest(result=result):
                self.sent = []
                self.http(result)
                self.assertIsNone(self.send())
                self.assertEqual(len(self.sent), 1)
        self.record.assert_not_called()

    def test_history_failure_never_changes_delivery(self):
        self.http({"id": REP, "user_id": BOT, "create_at": T0 + 1})
        self.record.side_effect = RuntimeError("db")
        self.assertEqual(self.send(), 1)
        self.assertEqual(len(self.sent), 1)


if __name__ == "__main__":
    main()
