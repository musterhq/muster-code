"""Small calibration and real document permission tests for managed plans."""
import sys,unittest
from types import SimpleNamespace as Row
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules['frappe']=Mock()
frappe.PermissionError=PermissionError
frappe.throw.side_effect=PermissionError
frappe.whitelist=lambda **kw: lambda f:f
from muster_enterprise import drawings

class Drawing(unittest.TestCase):
    # Spec: MUS-SPEC-13-1111A
    def test_user_must_calibrate_and_trace(self):
        plan=dict(page=1,width=800,height=600,scale=[[50,50],[150,50]],metres=4,parts=[
            dict(points=[[50,50],[150,50],[150,150],[50,150]],height=3,label='Office')])
        drawings.validate(plan)
        for change in [dict(metres=0),dict(scale=[[0,0],[0,0]]),dict(parts=[]),dict(page=-1),
                       dict(parts=[dict(points=[[50,50],[0,0],[801,3]],height=3,label="X")]),
                       dict(parts=[dict(points=[[0,0],[10,10],[20,20]],height=3,label="X")])]:
            with self.assertRaises(PermissionError):drawings.validate({**plan,**change})
    def test_wrong_record_or_file_never_returns_bytes(self):
        f=Row(attached_to_doctype='Project',attached_to_name='P1',file_name='plan.pdf',is_folder=False,
              file_size=100,is_remote_file=0,is_downloadable=lambda:True,get_content=Mock(return_value=b'%PDF-1.7'))
        self.assertFalse(drawings.eligible(f,'Project','P2'))
        f.is_downloadable=lambda:False
        self.assertFalse(drawings.eligible(f,'Project','P1'))
        f.get_content.assert_not_called()

if __name__=='__main__':unittest.main()
