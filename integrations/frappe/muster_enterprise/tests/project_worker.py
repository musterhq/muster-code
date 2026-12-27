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
if __name__=='__main__':unittest.main()
