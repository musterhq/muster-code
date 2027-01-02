"""Exercise discovery without a network connection, real key or site data."""
import gzip
import io
import zlib
import json
import socket
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Obj
from unittest.mock import Mock, patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
frappe=sys.modules["frappe"]=Mock()
frappe.whitelist=lambda **options:lambda fn:fn
frappe.PermissionError=PermissionError
frappe.ValidationError=ValueError
def fail(message,exc=ValueError,**kwargs):
    raise exc(message)
frappe.throw.side_effect=fail
from muster_enterprise import provider_catalog as catalog
from muster_enterprise import compat
compat.flow_installed = lambda: True  # A site with Frappe Flow (v16). tests/flow_absent.py covers a v15 site.

PUBLIC="93.184.216.34"
KEY="fixture-only-token"


def answer(ip):
    return (socket.AF_INET6 if ":" in ip else socket.AF_INET,socket.SOCK_STREAM,6,"",(ip,443))


class Catalog(unittest.TestCase):
    def setUp(self):
        frappe.reset_mock()
        frappe.has_permission.return_value=True
        self.doc=Obj(name="studio",provider="studio",enabled=1,api="chat_completions",
                     base_url="https://models.example.test/v1/",has_permission=Mock(return_value=True),
                     get_password=Mock(return_value=KEY))
        frappe.get_doc.return_value=self.doc
        frappe.get_list.return_value=[{"model_id":"studio/a-1","name":"Approved model"},
                                      {"model_id":"other/model","name":"Private"}]
        self.dns=patch.object(socket,"getaddrinfo",return_value=[answer(PUBLIC)]).start()
        self.pool=patch("urllib3.HTTPSConnectionPool").start()
        self.addCleanup(patch.stopall)
        self.request=self.pool.return_value.urlopen
        self.response=self.request.return_value
        self.response.status=200
        self.response.headers={"Content-Type":"application/json"}
        self.payload({"data":[{"id":"a-1"}]})

    def payload(self,value):
        self.response.read1.side_effect=[json.dumps(value).encode(),b""]

    # Spec: MUS-SPEC-02-1162AG (docs/spec/clauses/02-provider-catalog.md#mus-spec-02-1162ag)
    def test_discover(self):
        for api,base,path,header,key in (
            ("chat_completions","/v1","/v1/models","Authorization","Bearer "+KEY),
            ("responses","/route/v1/","/route/v1/models","Authorization","Bearer "+KEY),
            ("anthropic_messages","/route/v1","/route/v1/models?limit=1000","x-api-key",KEY),
            ("gemini","/v1beta","/v1beta/models?pageSize=1000","x-goog-api-key",KEY)):
            with self.subTest(api=api):
                self.doc.api=api
                self.doc.base_url="https://models.example.test"+base
                if api=="gemini":
                    self.payload({"models":[{"name":"models/a-1","supportedGenerationMethods":["generateContent"]},
                                             {"name":"models/embed","supportedGenerationMethods":["embedContent"]}]})
                else:
                    self.payload({"data":[{"id":"a-1","debug":KEY},{"id":"a-1"},{"id":"../x"},{"id":"<tag>"},
                                          {"id":"bad\nvalue"},{"id":KEY},{"id":None}]})
                self.assertEqual(catalog.discover("studio"),{"provider":"studio","models":[{"id":"a-1","registered":"Approved model"}]})
                call=self.pool.call_args
                self.assertEqual(call.args[0],PUBLIC)
                self.assertEqual(call.kwargs["server_hostname"],"models.example.test")
                self.assertEqual(call.kwargs["assert_hostname"],"models.example.test")
                self.assertEqual(call.kwargs["cert_reqs"],"CERT_REQUIRED")
                self.assertEqual(self.request.call_args.args,("GET",path))
                options=self.request.call_args.kwargs
                self.assertFalse(options["redirect"])
                self.assertFalse(options["retries"])
                self.assertEqual(options["headers"][header],key)
                self.assertEqual(options["headers"]["Host"],"models.example.test")
                self.assertNotIn(KEY,path)
        self.assertEqual(self.dns.call_count,4)
        frappe.only_for.assert_called_with("System Manager")
        self.assertEqual({call.args[0] for call in self.doc.has_permission.call_args_list},{"read","write"})
        self.assertFalse(frappe.get_all.called)

    # Spec: MUS-SPEC-02-1162AG
    def test_builtin_provider_and_readable_registration_only(self):
        self.doc.name="openai"
        self.doc.api=""
        self.doc.base_url=""
        frappe.has_permission.return_value=False
        builtins=Obj(MODEL_ENDPOINTS={"openai":"https://api.example.test/v1/models"})
        with patch.dict(sys.modules,{"flow_harness.model.discovery":builtins}):
            self.assertEqual(catalog.provider_base(self.doc),("responses","https://api.example.test/v1"))
            self.assertEqual(catalog.discover("openai"),{"provider":"openai","models":[{"id":"a-1","registered":""}]})
            self.assertEqual(self.request.call_args.args,("GET","/v1/models"))
            frappe.get_list.assert_not_called()
            self.doc.get_password.return_value=None
            with self.assertRaises(ValueError):
                catalog.discover("openai")
            self.assertEqual(self.request.call_count,1)

    # Spec: MUS-SPEC-02-1162AG
    def test_pinned_transport_does_not_resolve_again(self):
        endpoint=catalog.destination("https://regional.example.test:8443/v1beta/models/model:generateContent")
        self.dns.side_effect=AssertionError("Unexpected second lookup")
        catalog.request_json(endpoint,"POST",{"Content-Type":"application/json"},b"{}",timeout=27)
        self.assertEqual(self.request.call_args.args,("POST","/v1beta/models/model:generateContent"))
        self.assertEqual(self.request.call_args.kwargs["headers"]["Host"],"regional.example.test:8443")
        self.assertEqual(self.pool.call_args.kwargs["port"],8443)
        self.assertFalse(self.request.call_args.kwargs["retries"])
        self.assertFalse(self.request.call_args.kwargs["redirect"])
        self.response.close.assert_called_once()
        self.pool.return_value.close.assert_called_once()

    # Spec: MUS-SPEC-02-1162AG
    def test_permissions(self):
        with patch.object(frappe,"only_for",side_effect=PermissionError):
            with self.assertRaises(PermissionError):catalog.discover("studio")
        frappe.get_doc.assert_not_called()
        for access in ("read","write"):
            self.doc.has_permission.side_effect=lambda key:key!=access
            with self.assertRaises(PermissionError):catalog.discover("studio")
        self.doc.has_permission.side_effect=None
        for value in ("https://foreign.example","studio/../other"," studio","",None,["in",[]]):
            with self.assertRaises((ValueError,PermissionError)):catalog.discover(value)
        self.doc.enabled=0
        with self.assertRaises((ValueError,PermissionError)):catalog.discover("studio")
        self.doc.enabled=1
        self.doc.api="shell"
        with self.assertRaises(ValueError):catalog.discover("studio")
        self.doc.get_password.assert_not_called()
        self.request.assert_not_called()

    # Spec: MUS-SPEC-02-1162AG
    def test_addresses(self):
        for base in ("http://models.example","https://localhost","https://bad.example@models.example",
                     "https://models.example?key=secret","https://models.example/v1#other","https://models.example/../v1",
                     "https://models.example/%2f%2flocal","https://models.example/\\other","https://example.test\r\nBad: x"):
            self.doc.base_url=base
            with self.assertRaises(ValueError):catalog.discover("studio")
        self.doc.base_url="https://models.example/v1"
        for ip in ("127.0.0.1","::1","169.254.169.254","10.0.0.1","192.168.1.1","100.64.0.1","224.0.0.1",
                   "fc00::1","fe80::1","::ffff:127.0.0.1","64:ff9b::7f00:1","2002:7f00:1::"):
            self.dns.return_value=[answer(PUBLIC),answer(ip)]
            with self.subTest(ip=ip),self.assertRaises(ValueError):catalog.discover("studio")
        self.request.assert_not_called()
        self.doc.get_password.assert_not_called()

    # Spec: MUS-SPEC-02-1162AG
    # Spec: MUS-SPEC-02-1162AJ
    def test_large_catalog(self):
        data=[{"id":"x-"+str(i)} for i in range(1500)]+[{"id":"a-1"}]
        for value in ({"data":data},{"models":data},{"data":{"models":data}}):
            self.payload(value)
            result=catalog.discover("studio")["models"]
            self.assertEqual(len(result),1501)
            self.assertEqual(result[0],{"id":"a-1","registered":"Approved model"})
            self.assertTrue(any(r["id"]=="x-1499" for r in result))
        self.payload({"models":["model-one",{"name":"model-two"},{"id":"../x"}]})
        self.assertEqual([r["id"] for r in catalog.discover("studio")["models"]],["model-one","model-two"])
        for invalid in ({"info":"not a catalog"},{"data":[{"id":"<html>"}]},{"data":{"secret":"unusable"}}):
            self.payload(invalid)
            with self.assertRaises(ValueError):catalog.discover("studio")

    # Spec: MUS-SPEC-02-1162AG
    def test_bounds_and_failures(self):
        for status,headers,body in ((302,{"Location":"https://other.example"},"{}"),(401,{},KEY),(200,{},"bad"),
                                    (200,{"Content-Encoding":"gzip"},"{}"),(200,{},"x"*1048577),
                                    (200,{},json.dumps({"data":[{"id":"x"}]*(catalog.MAX_MODELS+1)})),
                                    (200,{},json.dumps({"data":[],"has_more":True}))):
            self.response.status=status
            self.response.headers=headers
            self.response.read1.side_effect=[body.encode(),b""]
            with self.assertRaises(ValueError) as error:catalog.discover("studio")
            self.assertNotIn(KEY,str(error.exception))
            self.assertNotIn("https://",str(error.exception))
        self.request.side_effect=TimeoutError(KEY)
        with self.assertRaises(ValueError) as error:catalog.discover("studio")
        self.assertNotIn(KEY,str(error.exception))

    # Spec: MUS-SPEC-02-1162AH (docs/spec/clauses/02-provider-catalog.md#mus-spec-02-1162ah)
    def test_discovery_compatibility(self):
        ipv6="2606:4700:4700::1111"
        self.dns.return_value=[answer(ipv6),answer(PUBLIC),answer(PUBLIC)]
        old=Mock(spec=["status","headers","read","close"])
        old.status=200
        old.headers={"Content-Encoding":"gzip"}
        page=json.dumps({"data":[{"id":"executor"}]}).encode()
        old.read.side_effect=[gzip.compress(page),b""]
        self.request.side_effect=[catalog.urllib3.exceptions.NewConnectionError(None,KEY),old]
        self.assertEqual(catalog.discover("studio")["models"],[{"id":"executor","registered":""}])
        self.assertEqual([call.args[0] for call in self.pool.call_args_list],[PUBLIC,ipv6])
        self.assertEqual(self.dns.call_count,1)
        self.assertEqual(self.doc.get_password.call_count,1)
        for call in self.pool.call_args_list:
            self.assertEqual(call.kwargs["server_hostname"],"models.example.test")
            self.assertEqual(call.kwargs["assert_hostname"],"models.example.test")
            self.assertEqual(call.kwargs["cert_reqs"],"CERT_REQUIRED")
        self.request.side_effect=None
        self.response.headers={"Content-Encoding":"deflate"}
        self.response.read1.side_effect=[zlib.compress(page),b""]
        self.assertEqual(catalog.discover("studio")["models"][0]["id"],"executor")

    # Spec: MUS-SPEC-02-1162AH
    def test_live_chat_reader_compatibility(self):
        response_type=catalog.urllib3.response.HTTPResponse
        body=gzip.compress(json.dumps({"choices":[{"message":{"content":"OK"}}]}).encode())
        endpoint=catalog.destination("https://models.example.test/v1/chat/completions")
        for old in (True, False):
            for short in (True, False):
                response=response_type(body=io.BytesIO(body),status=200,preload_content=False,
                    decode_content=False,headers={"Content-Encoding":"gzip","Content-Length":str(len(body)+int(short))})
                self.request.return_value=response
                previous=self.request.call_count
                with patch.object(response_type,"read1",property(),create=True) if old else self.subTest(old=old,short=short):
                    if short:
                        with self.assertRaises((ValueError,catalog.urllib3.exceptions.HTTPError)):
                            catalog.request_json(endpoint,"POST",{},b"{}")
                    else:
                        data=catalog.request_json(endpoint,"POST",{},b"{}")
                        self.assertEqual(data["choices"][0]["message"]["content"],"OK")
                self.assertEqual(self.request.call_count,previous+1)

    # Spec: MUS-SPEC-02-1162AH
    def test_redacted_failures_and_no_post_retry(self):
        self.dns.return_value=[answer(PUBLIC),answer("8.8.8.8")]
        for status,encoding,body,pattern in (
                (403,"identity",KEY.encode(),"HTTP 403"), (301,"identity",KEY.encode(),"HTTP 301"),
                (200,"br",KEY.encode(),"encoding"),(200,"identity",KEY.encode(),"JSON"),
                (200,"gzip",gzip.compress(b"x"*(catalog.MAX_BYTES+1)),"size"),
                (200,"gzip",gzip.compress(b"{}")[:-2],"encoding")):
            self.response.status=status
            self.response.headers={"Content-Encoding":encoding}
            self.response.read1.side_effect=[body,b""]
            previous=self.request.call_count
            with self.assertRaisesRegex(ValueError,pattern) as error:
                catalog.discover("studio")
            self.assertEqual(self.request.call_count,previous+1)
            self.assertNotIn(KEY,str(error.exception))
            self.assertNotIn("models.example.test",str(error.exception))
        self.request.side_effect=catalog.urllib3.exceptions.SSLError(KEY)
        previous=self.request.call_count
        with self.assertRaisesRegex(ValueError,"TLS"):catalog.discover("studio")
        self.assertEqual(self.request.call_count,previous+1)
        self.request.side_effect=TimeoutError(KEY)
        previous=self.request.call_count
        with self.assertRaises((ValueError,TimeoutError)):
            catalog.request_json(catalog.destination(self.doc.base_url),"POST",{},b"{}")
        self.assertEqual(self.request.call_count,previous+1)
        self.dns.side_effect=socket.gaierror(KEY)
        with self.assertRaisesRegex(ValueError,"DNS") as error:catalog.discover("studio")
        self.assertNotIn(KEY,str(error.exception))


if __name__=="__main__":
    unittest.main()
