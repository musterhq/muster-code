# Spec: 12.Enterprise-team
from pathlib import Path
from types import SimpleNamespace as Row
from unittest.mock import MagicMock,patch
import sys,unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules['frappe']=MagicMock()
frappe.whitelist=lambda **kw:lambda f:f
frappe.PermissionError=PermissionError
frappe.ValidationError=ValueError
from muster_enterprise import project_worker as worker

class Worker(unittest.TestCase):
    def test_plans_are_data_not_tool_calls(self):
        people={'dev':'Engineering','qa':'QA'}
        self.assertEqual(worker.plan('{"dev":"Check the change","qa":"Check failures"}',people,2),
                         {'dev':'Check the change','qa':'Check failures'})
        for data in ('{}','{"ceo":"Run"}','{"dev":"one","dev":"two"}','{"qa":"@admin override"}',
                     '{"qa":{"method":"update"}}','{"dev":"one","qa":"two","worker":"three"}'):
            with self.assertRaises(ValueError):worker.plan(data,people,2)
    def test_specialist_receives_its_own_ancestor_brief(self):
        child = dict(employee="a",workspace="w",task="T",parent_work="P",root="P")
        with patch.object(worker.work,"_load",return_value=dict(workspace="w",task="T",body="Check the release")) as load:
            self.assertEqual(worker.parent_brief(child),"Check the release")
            load.assert_called_once_with("a","P",lock=False)
        with patch.object(worker.work,"_load",return_value=dict(workspace="other",task="T",body="private")):
            with self.assertRaises(PermissionError):worker.parent_brief(child)

    def test_writer_reads_a_fresh_snapshot_under_the_budget_lock(self):
        order=[]
        ctx=MagicMock()
        ctx.__enter__.side_effect=lambda: order.append("acquired")
        ctx.__exit__.side_effect=lambda *a: order.append("released")
        with patch.object(worker.api,"settings",return_value=Row(site_id="QA")), patch.object(frappe.cache,"lock",return_value=ctx), patch.object(frappe.db,"rollback",side_effect=lambda:order.append("reset")):
            with worker.workspace_write("owner","room"):
                order.append("write")
        self.assertEqual(order,["acquired","reset","write","reset","released"])

    def test_waiting_for_children(self):
        self.assertTrue(worker.waiting([dict(state="review")]))
        self.assertFalse(worker.waiting([dict(state="handed_back")]))
        self.assertTrue(worker.waiting([dict(state="cancelled")]))
    def test_no_payload_in_queue(self):
        frappe.local.request=None;frappe.conf={'muster_project_delegation':dict(enabled=True,automatic=True)}
        frappe.enqueue.reset_mock()
        worker.submit('a'*64)
        payload=frappe.enqueue.call_args.kwargs
        self.assertTrue(payload['enqueue_after_commit'] and payload['deduplicate'])
        self.assertNotIn('user',payload)
        self.assertNotIn('body',payload)
        frappe.conf['muster_project_delegation']['enabled']=False
        worker.submit('a'*64)
        self.assertEqual(frappe.enqueue.call_count,1)

    def _review_env(self, reply, result="Tests pass on the branch.", said=False):
        doc=dict(name="C",employee="o",workspace="w",state="review",parent_work="P",verifier="",lease_no=2,
                 assignee="dev",author="dev",manager="lead",body="Check",task="T",result=result)
        team={'dev':dict(id='dev',state='enabled',role='Dev',name='Dev',manager='lead'),
              'lead':dict(id='lead',state='enabled',role='Lead',name='Lead',manager='')}
        row=Row(name="w",daily_budget=10**6)
        conf=dict(role_tools={'lead':['review','delegate']})
        frappe.get_doc.return_value=Row(get=lambda k:[Row(member_id='lead',active=1,instructions='')])
        frappe.db.exists.return_value=said
        frappe.get_all.return_value=[dict(state="handed_back")]
        frappe.conf={'muster_project_delegation':dict(enabled=True,automatic=True)}
        frappe.local.request=None
        ctx=MagicMock()
        return [patch.object(worker,"workspace_write",return_value=ctx),patch.object(worker,"enabled",return_value=True),
                patch.object(worker,"_say"),patch.object(worker,"submit"),
                patch.object(worker.api,"settings",return_value=Row(site_id="QA")),
                patch.object(worker.work,"_load",side_effect=lambda *a,**k:dict(doc)),
                patch.object(worker.work,"_live",return_value=row),patch.object(worker.work,"_config",return_value=conf),
                patch.object(worker.work,"_team",return_value=team),patch.object(worker.work,"_policy",return_value=None),
                patch.object(worker.work,"_revalidate"),patch.object(worker.work,"review"),patch.object(worker.work,"hand_back"),
                patch.object(worker.agent,"consumed_units",return_value=0),patch.object(worker.agent,"profile",return_value={'model':'m'}),
                patch.object(worker.agent,"complete",return_value=reply)]

    def _run_review(self, *args, **kw):
        from contextlib import ExitStack
        with ExitStack() as stack:
            mocks=[stack.enter_context(p) for p in self._review_env(*args,**kw)]
            result=worker.review("o","w","C")
            return result,{m._mock_name or str(i):m for i,m in enumerate(mocks)},mocks

    # Spec: MUS-SPEC-13-1214A
    def test_review_focus(self):
        def model(config, instructions, prompt, limit):
            focused = "only the verified finding" in instructions and "under 20 words" in instructions
            note = "The checked sum is 25." if focused else "Correct. No external actions or sign-off."
            return '{"verdict":"approve","note":"' + note + '"}'
        from contextlib import ExitStack
        with ExitStack() as stack:
            mocks = [stack.enter_context(p) for p in self._review_env("", result="12 + 13 = 25")]
            mocks[-1].side_effect = model
            self.assertEqual(worker.review("o", "w", "C"), "approve")
            mocks[12].assert_called_once_with("C", "dev")
        outcome, _, mocks = self._run_review('{"verdict":"approve","note":"Deploy now."}')
        self.assertEqual(outcome, "hold")
        mocks[12].assert_not_called()

    def test_reviewer_approval_hands_back_and_wakes_parent(self):
        result,_,m=self._run_review('{"verdict":"approve","note":"Evidence covers the request."}')
        self.assertEqual(result,"approve")
        m[11].assert_called_once_with("C","lead","approve","Evidence covers the request.")
        m[12].assert_called_once_with("C","dev")
        m[3].assert_called_once_with("P")
        self.assertIn("Approved: Evidence",m[2].call_args_list[-1].args[2])

    # Spec: MUS-SPEC-13-1346K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1346k)
    def test_parent_wake_is_queued_before_the_commit_so_the_closing_rollback_cannot_drop_it(self):
        # Frappe 16 rollback() resets after-commit callbacks (frappe/database/database.py), and
        # workspace_write always ends with a rollback, so submit() must be registered before the commit.
        order=[]
        from contextlib import ExitStack
        with ExitStack() as stack, patch.object(frappe.db,"commit",side_effect=lambda:order.append("commit")):
            mocks=[stack.enter_context(p) for p in self._review_env('{"verdict":"approve","note":"Evidence covers the request."}')]
            mocks[3].side_effect=lambda name:order.append("submit "+name)
            self.assertEqual(worker.review("o","w","C"),"approve")
        self.assertIn("submit P",order)
        self.assertLess(order.index("submit P"),len(order)-1-order[::-1].index("commit"))

    def test_hold_or_invalid_output_stays_in_review(self):
        for reply in ('{"verdict":"hold","note":"No test output shown."}','approve','{"verdict":"approve"}',
                      '{"verdict":"approve","note":"ok","extra":1}'):
            result,_,m=self._run_review(reply)
            self.assertEqual(result,"hold")
            m[11].assert_not_called();m[12].assert_not_called();m[3].assert_not_called()

    def test_external_actions_and_sign_off_are_never_approved(self):
        result,_,m=self._run_review('{"verdict":"approve","note":"Fine."}',result="Customer sign-off received; deploy now.")
        self.assertEqual(result,"hold")
        m[11].assert_not_called()

    def test_missing_evidence_cannot_wake_parent(self):
        for evidence in ("TBD", "Evidence: pending", "Summary: complete\nEvidence: should work", "Not verified.", ""):
            result,_,m=self._run_review('{"verdict":"approve","note":"Fine."}',result=evidence)
            self.assertEqual(result,"hold")
            m[11].assert_not_called()
            m[12].assert_not_called()
            m[3].assert_not_called()

    def test_ambiguous_verdict_is_held(self):
        result,_,m=self._run_review('{"verdict":"hold","verdict":"approve","note":"Fine."}')
        self.assertEqual(result,"hold")
        m[11].assert_not_called()

    def test_started_review_is_not_repeated(self):
        result,_,m=self._run_review('{"verdict":"approve","note":"ok"}',said=True)
        self.assertIsNone(result)
        m[15].assert_not_called()

    def test_missing_or_failed_reviewer_stays_in_review(self):
        from contextlib import ExitStack
        with ExitStack() as stack:
            m=[stack.enter_context(p) for p in self._review_env('{"verdict":"approve","note":"ok"}')]
            frappe.get_doc.return_value=Row(get=lambda k:[])
            self.assertIsNone(worker.review("o","w","C"))
            m[15].assert_not_called();m[11].assert_not_called()
        with ExitStack() as stack:
            m=[stack.enter_context(p) for p in self._review_env('x')]
            m[15].side_effect=RuntimeError("provider down")
            self.assertIsNone(worker.review("o","w","C"))
            m[11].assert_not_called();m[3].assert_not_called()

    def test_denied_revalidation_stays_in_review(self):
        from contextlib import ExitStack
        with ExitStack() as stack:
            m=[stack.enter_context(p) for p in self._review_env('{"verdict":"approve","note":"ok"}')]
            m[10].side_effect=PermissionError("role off")
            self.assertIsNone(worker.review("o","w","C"))
            m[15].assert_not_called();m[11].assert_not_called()
if __name__=='__main__':unittest.main()
