"""Small calibration and real document permission tests for managed plans."""
import sys,unittest
from types import SimpleNamespace as Row
from pathlib import Path
from unittest.mock import Mock, patch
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

class CadAttachments(unittest.TestCase):
    """DXF and DWG files attached to a record are listed and read for the CAD pane; only PDFs keep geometry."""
    def file(self, name, data):
        return Row(name=name, attached_to_doctype='Project', attached_to_name='P1', file_name=name, is_folder=False,
                   file_size=len(data), is_remote_file=0, is_downloadable=lambda: True, modified='2027-01-02 10:00:00.123456',
                   get_content=Mock(return_value=data))

    def setUp(self):
        self.files = {f.name: f for f in (
            self.file('plan.pdf', b'%PDF-1.7 plan'), self.file('site.dxf', b'  0\nSECTION\n  2\nENTITIES\n  0\nENDSEC\n  0\nEOF\n'),
            self.file('floor.DWG', b'AC1032' + bytes(40)), self.file('notes.txt', b'hello'),
            self.file('fake.dwg', b'%PDF-1.7 not a drawing'), self.file('binary.dxf', b'AutoCAD Binary DXF\r\n\x1a\x00'))}
        frappe.get_all.reset_mock(return_value=True, side_effect=True)
        frappe.get_all.return_value = list(self.files)
        frappe.get_doc.side_effect = lambda doctype, name: self.files[name]
        frappe.db.get_value.return_value = None
        context = patch.object(drawings, '_context', return_value=(Row(site_id='S'), 'u@example.test'))
        context.start()
        self.addCleanup(context.stop)

    # Spec: MUS-SPEC-13-1339K
    def test_cad_attachments_are_listed_beside_pdf_plans(self):
        rows = drawings.files('W', 'Project', 'P1')['rows']
        self.assertEqual([r['title'] for r in rows], ['plan.pdf', 'site.dxf', 'floor.DWG', 'fake.dwg', 'binary.dxf'])
        query = frappe.get_all.call_args.kwargs
        self.assertEqual(query['or_filters'], [['file_name', 'like', '%.pdf'], ['file_name', 'like', '%.dxf'], ['file_name', 'like', '%.dwg']])
        self.assertEqual(query['filters'], {'attached_to_doctype': 'Project', 'attached_to_name': 'P1', 'is_folder': 0})

    # Spec: MUS-SPEC-13-1339K
    def test_cad_drawing_is_read_only_and_checked_by_content(self):
        import base64
        row = drawings.read('W', 'Project', 'P1', 'site.dxf', '1')['rows'][0]
        self.assertEqual(base64.b64decode(row['data']), self.files['site.dxf'].get_content())
        self.assertEqual(row['geometry'], '')
        self.assertTrue(drawings.read('W', 'Project', 'P1', 'floor.DWG', '1')['rows'][0]['data'])
        frappe.get_doc.side_effect = lambda doctype, name: self.files[name]
        for name, page, geometry in (('site.dxf', '1', '{}'), ('site.dxf', '2', None), ('fake.dwg', '1', None),
                                     ('binary.dxf', '1', None), ('notes.txt', '1', None)):
            with self.assertRaises(PermissionError, msg=name):
                drawings.read('W', 'Project', 'P1', name, page, geometry)


if __name__=='__main__':unittest.main()
