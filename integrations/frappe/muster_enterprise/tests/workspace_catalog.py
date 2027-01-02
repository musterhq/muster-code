# Spec: MUS-SPEC-04-1176A
import json,sys,unittest
from pathlib import Path
from unittest.mock import MagicMock,patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=MagicMock()
frappe.whitelist=lambda **kw:lambda f:f
frappe.conf={}
# Flow is installed on this site: only its DocType exists, no Flow Model matches a label.
frappe.db.exists.side_effect=lambda dt,name=None,*a,**kw: dt=="DocType" and name=="Flow Model"
frappe.session.user="user"
frappe.PermissionError=PermissionError
from muster_enterprise import assigned_models as models
class Catalog(unittest.TestCase):
    def test_more_than_200(self):
        names=["Model-%04d"%i for i in range(1201)]
        def page(*a,**kw):
            start=kw.get("start",0)
            return names[start:start+kw["limit_page_length"]]
        frappe.get_list.side_effect=page
        with patch.object(models,"resolve",return_value=True):
            self.assertEqual(models.available(),["Flow · "+n for n in names])
    def test_workspace_choices(self):
        from muster_enterprise import workspace_catalog as lib
        ids=["router/test-%d"%i for i in range(1074)]+["whisper-1","tts","aihorde/image","openai/dall-e-3","openai/text-embedding-ada-002","deepgram/nova","xai/grok-imagine-video","openai/gpt-4o-mini-transcribe"]
        base=dict(name="Executor",provider="main",api="chat_completions",custom="chat_completions",url="https://example.com/v1/chat/completions",base="https://example.com/v1",kind="flow",model="executor",user="user")
        data=lib.prepare(base,ids)
        self.assertEqual(len(data["chat"]),1074)
        self.assertEqual(len(data["other"]),8)
        self.assertNotIn("key",data)
        row=MagicMock(name="workspace")
        row.name="north"
        with patch.object(lib,"stored",side_effect=lambda w:data if w=="north" else {}),patch.object(models,"_model",return_value=base),patch.object(lib,"registered",return_value=set()):
            self.assertEqual(len(lib.choices("north")),1074)
            self.assertEqual(lib.choices("south"),[])
            route=models.resolve("main/router/test-959","north")
            self.assertEqual(route["model"],"router/test-959")
            self.assertIsNone(models.resolve("main/router/test-959","south"))
            self.assertIsNone(models.resolve("main/router/test-959"))
            self.assertIsNone(models.resolve("main/tts","north"))
            with patch.object(frappe.db,"exists",return_value=True):
                self.assertIsNone(models.resolve("main/router/test-959","north"))
            with patch.object(models,"_model",return_value=None):
                self.assertIsNone(models.resolve("main/router/test-959","north"))
    def test_only_system_manager_can_refresh(self):
        from muster_enterprise import workspace_catalog as lib
        with patch.object(frappe,'only_for',side_effect=PermissionError):
            with self.assertRaises(PermissionError):lib.sync("north")
    def test_no_preference_cross_workspace(self):
        from muster_enterprise import workspace_catalog as lib
        self.assertNotEqual(lib.preference_key("north"), lib.preference_key("south"))
if __name__=='__main__':unittest.main()
