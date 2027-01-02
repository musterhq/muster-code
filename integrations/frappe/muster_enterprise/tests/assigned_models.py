import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Obj, ModuleType
from unittest.mock import MagicMock, patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe = ModuleType('frappe')
frappe.conf = {'muster_models':{'Existing':{'kind':'chat','model':'old'}}}
frappe.session = Obj(user='staff')
frappe.whitelist = lambda **kw: lambda f:f
frappe.only_for = MagicMock()
frappe.get_roles = lambda *args:['Flow User','QA']
frappe.get_list = MagicMock(return_value=['Executor'])
frappe.get_doc = MagicMock()
# Flow is installed (Frappe v16 with Flow). tests/settings_models.py also runs without Flow.
frappe.db = Obj(exists=lambda dt, name=None: dt == 'DocType' and name == 'Flow Model', get_single_value=lambda *a: None)
flow = ModuleType('frappe.flow.lib.model')
flow.model_config = MagicMock(return_value=dict(api='chat_completions',api_base='https://router.example/v1',model='main/executor',api_key='fixture-secret'))
sys.modules.update({'frappe':frappe,'frappe.flow.lib.model':flow})
from muster_enterprise import agent

class AssignedModels(unittest.TestCase):
    def setUp(self):
        self.model=Obj(name='Executor',model_id='main/executor',enabled=1,embedding=0,
                       provider='main',base_url='',roles=[Obj(role='QA')],has_permission=lambda x:True)
        self.provider=Obj(name='main',enabled=1,api='chat_completions',base_url='https://router.example/v1')
        frappe.get_doc.side_effect=lambda dt,name: {'Flow Model':self.model,'Flow Provider':self.provider}[dt]
        self.row=Obj(agent_profile='Flow · Executor')
        flow.model_config.reset_mock()

    # Spec: MUS-SPEC-01-1157A (docs/spec/clauses/01-flow-models.md#mus-spec-01-1157a)
    def test_select_and_use(self):
        self.assertIsNotNone(agent.profile(self.row))
        from muster_enterprise.assigned_models import available
        self.assertEqual(available(),['Existing','Flow · Executor'])
        self.assertNotIn('fixture-secret',str(agent.profile(self.row)))
        with patch('socket.getaddrinfo',return_value=[(2,1,6,"",("93.184.216.34",443))]), patch('urllib3.HTTPSConnectionPool') as pool:
            call=pool.return_value.urlopen
            call.return_value.status=200
            call.return_value.headers={}
            call.return_value.read1.side_effect=[b'{"choices":[{"message":{"content":"OK"}}]}', b'']
            self.assertEqual(agent.complete(agent.profile(self.row),'rules','question',100),'OK')
            self.assertEqual(call.call_args.args,('POST','/v1/chat/completions'))
            self.assertEqual(pool.call_args.kwargs['assert_hostname'],'router.example')
            self.assertEqual(json.loads(call.call_args.kwargs['body'])['model'],'executor')
            self.assertFalse(call.call_args.kwargs['redirect'])
            self.assertEqual(call.call_args.kwargs['headers']['Authorization'],'Bearer fixture-secret')
            flow.model_config.assert_called_once_with('Executor')

    # Spec: MUS-SPEC-01-1157B (docs/spec/clauses/01-flow-models.md#mus-spec-01-1157b)
    def test_revocation(self):
        self.assertEqual(agent.profile(Obj(agent_profile='Existing'))['model'],'old')
        initial=agent.profile(self.row)
        self.assertTrue(initial)
        for doc,key,invalid in [(self.provider,'enabled',0),(self.model,'enabled',0),
              (self.model,'roles',[Obj(role='Other')]),(self.model,'embedding',1),
              (self.model,'has_permission',lambda x:False),(self.provider,'api','unsupported'),
              (self.provider,'base_url','http://bad.test'),(self.model,'base_url','https://other.test/v1')]:
            before=getattr(doc,key)
            setattr(doc,key,invalid)
            with self.subTest(key=key):
                self.assertIsNone(agent.profile(self.row))
                with self.assertRaises(ValueError):agent.complete(initial,'rules','hello',10)
            setattr(doc,key,before)
        self.assertFalse(flow.model_config.called)

if __name__=='__main__':unittest.main()
