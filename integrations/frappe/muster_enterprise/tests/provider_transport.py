"""Drive private employee turns through synthetic Flow providers. No live credentials or DNS."""
import json
import socket
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as Obj
from unittest.mock import MagicMock, patch
# Bench-only libraries. The desktop CI runs this suite with a plain python3; every network call is patched.
for _name in ("requests", "urllib3"):
    try:
        __import__(_name)
    except ImportError:
        sys.modules[_name] = MagicMock()

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
frappe = sys.modules["frappe"] = MagicMock()
frappe.whitelist = lambda **kw: lambda fn: fn
frappe.conf = {}
flow = sys.modules["frappe.flow.lib.model"] = MagicMock()
from muster_enterprise import agent, assigned_models, flow_chat

KEY = "server-side-fixture-secret"
USER = "employee@example.test"
TOOLS = [{"type":"function", "function":{"name":"lookup", "description":"Look up a task",
                                        "parameters":{"type":"object","properties":{"id":{"type":"string"}}}}}]
ARGS = {"id":"T-5"}
WIRE = {
    "chat_completions": ("/v1/chat/completions", "Authorization", "Bearer "+KEY),
    "responses": ("/v1/responses", "Authorization", "Bearer "+KEY),
    "anthropic_messages": ("/v1/messages", "x-api-key", KEY),
    "gemini": ("/v1beta/models/task-model:generateContent", "x-goog-api-key", KEY),
}


def reply(api, tool=False):
    if api == "chat_completions":
        message = {"content":"Ready"}
        if tool:
            message["tool_calls"] = [{"type":"function","function":{"name":"lookup","arguments":json.dumps(ARGS)}}]
        return {"choices":[{"message":message}], "usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}
    if api == "responses":
        output = {"type":"function_call","name":"lookup","arguments":json.dumps(ARGS)} if tool else {
            "type":"message","role":"assistant","content":[{"type":"output_text","text":"Ready"}]}
        return {"status":"completed","output":[output],"usage":{"input_tokens":12,"output_tokens":4,"total_tokens":16}}
    if api == "anthropic_messages":
        block = {"type":"tool_use","name":"lookup","input":ARGS} if tool else {"type":"text","text":"Ready"}
        return {"content":[block],"usage":{"input_tokens":9,"cache_read_input_tokens":3,"output_tokens":4}}
    part = {"functionCall":{"name":"lookup","args":ARGS}} if tool else {"text":"Ready"}
    return {"candidates":[{"content":{"parts":[{"thought":True,"text":"private"},part]}}],
            "usageMetadata":{"promptTokenCount":12,"candidatesTokenCount":3,"thoughtsTokenCount":1,"totalTokenCount":16}}


class ProviderTransport(unittest.TestCase):
    def setUp(self):
        self.addCleanup(patch.stopall)
        frappe.session.user = USER
        frappe.get_roles.return_value = ["Staff"]
        frappe.request.headers = {"Authorization":"Bearer session-never-forward"}
        self.row = Obj(agent_profile="Flow · Review")
        self.model = Obj(enabled=1, embedding=0, name="Review", provider="studio", roles=[Obj(role="Staff")],
                         has_permission=lambda op: op=="read", base_url="")
        self.provider = Obj(name="studio", enabled=1, provider="studio")
        frappe.get_doc.side_effect=lambda dt,name: {"Flow Model":self.model,"Flow Provider":self.provider}[dt]
        self.dns = patch("socket.getaddrinfo",return_value=[(socket.AF_INET,socket.SOCK_STREAM,6,"",("93.184.216.34",443))]).start()
        self.pool = patch("urllib3.HTTPSConnectionPool").start()
        self.post = self.pool.return_value.urlopen
        self.response = self.post.return_value
        self.response.status=200
        self.response.headers={}
        self.legacy = patch("requests.Session").start()
        self.route("responses")

    def route(self,api):
        self.provider.api=api
        self.provider.base_url="https://models.example.test/"+("v1beta" if api=="gemini" else "v1")
        self.model.model_id="studio/"+("models/" if api=="gemini" else "")+"task-model"
        flow.model_config.reset_mock()
        flow.model_config.return_value=dict(api=api,api_base=self.provider.base_url,model=self.model.model_id,
            api_key=KEY,model_params={"headers":{"Authorization":"session-never-forward"},"max_tokens":999999,"model":"other"})

    def respond(self,data):
        self.response.read1.side_effect=[json.dumps(data).encode(), b""]

    # Spec: MUS-SPEC-02-1162AF (docs/spec/clauses/02-provider-transport.md#mus-spec-02-1162af)
    def test_employee_completion_and_tools(self):
        for api,(path,auth,key) in WIRE.items():
            self.route(api)
            for tool in (False,True):
                with self.subTest(api=api,tool=tool):
                    config=agent.profile(self.row)
                    self.assertTrue(config)
                    self.assertNotIn(KEY,str(config))
                    self.respond(reply(api,tool))
                    usage={}
                    answer=agent.complete(config,"rules","question",80,tools=TOOLS,chat_usage=usage)
                    self.assertEqual(answer,{"name":"lookup","args":ARGS} if tool else "Ready")
                    self.assertEqual(usage,{"prompt":12,"total":16})
                    self.assertEqual(self.pool.call_args.args[0],"93.184.216.34")
                    self.assertEqual(self.pool.call_args.kwargs["assert_hostname"],"models.example.test")
                    self.assertEqual(self.post.call_args.args,("POST",path))
                    options=self.post.call_args.kwargs
                    self.assertFalse(options["redirect"])
                    self.assertFalse(options["retries"])
                    self.assertEqual(options["headers"][auth],key)
                    self.assertNotIn("session-never-forward",str(options))
                    data=json.loads(options["body"])
                    self.assertNotIn(KEY,str(data))
                    self.assertIn("question",str(data))
                    self.assertIn("rules",str(data))
                    self.assertIn("lookup",str(data["tools"]))
                    if api=="gemini":
                        self.assertEqual(data["generationConfig"]["maxOutputTokens"],80)
                    else:
                        self.assertEqual(data["model"],"task-model")
                        self.assertEqual(data.get("max_tokens",data.get("max_output_tokens")),80)
            flow.model_config.assert_called_with("Review")
        self.legacy.assert_not_called()

    # Spec: MUS-SPEC-02-1162AF
    def test_revocation_and_destinations(self):
        initial=agent.profile(self.row)
        self.assertTrue(initial)
        for obj,key,value in [(frappe.session,"user","someone-else"),(self.model,"roles",[Obj(role="Finance")]),
                              (self.model,"base_url","https://unrelated.test/v1"),(self.provider,"enabled",0),
                              (self.provider,"base_url","https://unrelated.test/v1"),(self.provider,"api","gemini")]:
            with patch.object(obj,key,value),self.assertRaises(ValueError):
                agent.complete(initial,"rules","question",80)
        flow.model_config.assert_not_called()
        for field,bad in [("model","another/task-model"),("api","chat_completions"),("api_base","https://other.example/v1"),
                          ("api_key","secret\r\nHeader: value")]:
            with patch.dict(flow.model_config.return_value,{field:bad}),self.assertRaises(ValueError):
                agent.complete(initial,"rules","question",80)
        self.dns.return_value=[(socket.AF_INET,socket.SOCK_STREAM,6,"",("127.0.0.1",443))]
        with self.assertRaises(ValueError):agent.complete(initial,"rules","question",80)
        self.post.assert_not_called()
        self.dns.return_value=[(socket.AF_INET,socket.SOCK_STREAM,6,"",("93.184.216.34",443))]
        self.response.status=302
        with self.assertRaises(ValueError) as error:agent.complete(initial,"rules","question",80)
        self.assertNotIn(KEY,str(error.exception))
        self.assertFalse(self.post.call_args.kwargs["redirect"])

    # Spec: MUS-SPEC-02-1162AF
    def test_invalid_usage_and_output(self):
        for api in WIRE:
            self.route(api)
            config=assigned_models.resolve(self.row.agent_profile)
            self.assertTrue(config)
            data=reply(api)
            data["usageMetadata" if api=="gemini" else "usage"]={"input_tokens":True,"output_tokens":3}
            usage={}
            self.respond(data)
            self.assertEqual(agent.complete(config,"rules","question",80,chat_usage=usage),"Ready")
            self.assertFalse(usage)
            multiple=reply(api,True)
            if api=="chat_completions":multiple["choices"][0]["message"]["tool_calls"]*=2
            if api=="responses":multiple["output"]*=2
            if api=="anthropic_messages":multiple["content"]*=2
            if api=="gemini":multiple["candidates"][0]["content"]["parts"]*=2
            self.respond(multiple)
            with self.assertRaises(ValueError):agent.complete(config,"rules","question",80,tools=TOOLS)
            self.respond(reply(api,True))
            with self.assertRaises(ValueError):agent.complete(config,"rules","question",80,tools=[])
            self.respond(json.loads(json.dumps(reply(api,True)).replace('lookup','unauthorized')))
            with self.assertRaises(ValueError):agent.complete(config,"rules","question",80,tools=TOOLS)

    # Spec: MUS-SPEC-02-1162AF
    def test_builtin_defaults_and_inflight_revocation(self):
        defaults={"openai":"https://api.example.test/v1/models",
                  "anthropic":"https://a.example.test/v1/models",
                  "gemini":"https://g.example.test/v1beta/models",
                  "deepseek":"https://d.example.test/models"}
        module=Obj(MODEL_ENDPOINTS=defaults)
        with patch.dict(sys.modules,{"flow_harness.model.discovery":module}):
            for owner,api in zip(defaults,["responses","anthropic_messages","gemini","chat_completions"]):
                self.provider.api=""
                self.provider.name=self.model.provider=owner
                self.model.model_id=owner+"/task-model"
                self.provider.base_url=""
                flow.model_config.return_value=dict(model=self.model.model_id,api_base=None,api_key=KEY)
                self.respond(reply(api))
                config=agent.profile(self.row)
                self.assertEqual(config["api"],api)
                self.assertEqual(agent.complete(config,"rules","task",60),"Ready")
                with patch.object(self.provider,"base_url","https://unrelated.example.test/v1"):
                    self.assertIsNone(agent.profile(self.row))
                with patch.dict(flow.model_config.return_value,{"api_key":None}),self.assertRaises(ValueError):
                    agent.complete(config,"rules","task",60)
            def revoke(*args,**kwargs):
                self.model.roles=[Obj(role="Administrator")]
                return self.response
            self.post.side_effect=revoke
            self.respond(reply("chat_completions"))
            usage={}
            with self.assertRaises(ValueError):agent.complete(config,"rules","task",60,chat_usage=usage)
            self.assertFalse(usage)

    # Spec: MUS-SPEC-02-1162AF
    def test_gateway_and_deployment(self):
        self.provider.api=""
        self.provider.base_url=""
        self.provider.name=self.model.provider="grove"
        self.model.model_id="grove/vendor/task-model"
        gateway="https://gateway.example.test"
        flow.site_key.return_value={"gateway_url":gateway,"api_key":KEY}
        flow.model_config.return_value=dict(model=self.model.model_id,api_base=gateway,api_key=KEY)
        self.respond(reply("chat_completions"))
        with patch.dict(sys.modules,{"flow_harness.model.providers.grove":Obj(is_claude=lambda name:False)}):
            self.assertEqual(agent.complete(agent.profile(self.row),"rules","task",60),"Ready")
        self.assertEqual(self.post.call_args.args,("POST","/openai/v1/chat/completions"))
        self.assertEqual(json.loads(self.post.call_args.kwargs["body"])["model"],"vendor/task-model")
        self.provider.name=self.model.provider="azure"
        self.model.model_id="azure/task-model"
        self.model.model_params=lambda:{"deployment":"team-deployment"}
        self.provider.base_url="https://team.openai.azure.com"
        flow.model_config.return_value=dict(model=self.model.model_id,api_base=self.provider.base_url,api_key=KEY,
                                           model_params={"deployment":"team-deployment"})
        self.respond(reply("responses"))
        with patch.dict(sys.modules,{"flow_harness.model.catalog":Obj(model_facts=lambda name:Obj(api="responses")),
                                      "flow_harness.model.providers.azure":Obj(openai_base=lambda base:base+"/openai/v1")}):
            self.assertEqual(agent.complete(agent.profile(self.row),"rules","task",60),"Ready")
            self.assertEqual(self.post.call_args.kwargs["headers"]["api-key"],KEY)
            self.assertEqual(json.loads(self.post.call_args.kwargs["body"])["model"],"team-deployment")
            self.provider.base_url="https://team.openai.azure.com.evil.test"
            self.assertIsNone(agent.profile(self.row))


if __name__=="__main__":
    unittest.main()
