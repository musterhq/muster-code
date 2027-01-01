# Spec: docs/spec/clauses/06-mailboxes.md#empty-search
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=Mock()
frappe.whitelist=lambda **kw:lambda fn:fn
from muster_enterprise import google

class Empty(unittest.TestCase):
    def test_no_content_only_for_mail_list(self):
        with patch('requests.Session.request',return_value=Mock(status_code=204,content=b"")) as request:
            rows=google._mail("subject:absent",lambda url,**kw: google._http("GET",url,params=kw))
            self.assertEqual(rows,[])
            self.assertEqual(request.call_count,1)
            for method,url in [('POST',google.TOKEN),('GET',google.MAIL+'/123'),('GET',google.MAIL.replace('messages','profile'))]:
                with self.assertRaises(OSError):
                    google._http(method,url)

if __name__=='__main__':
    unittest.main()
