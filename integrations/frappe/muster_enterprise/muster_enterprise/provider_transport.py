"""Bounded, one-turn Flow transports. No ambient credentials or model-controlled HTTP fields."""
import json
import re
import uuid
from urllib.parse import urlsplit

from muster_enterprise import provider_catalog

SUFFIX = {"responses": "/responses", "chat_completions": "/chat/completions",
          "anthropic_messages": "/messages"}
UNAVAILABLE = "The assigned model could not answer. Check its configuration and access."


def endpoint(provider, model_id, base):
    """Resolve saved provider settings without opening a connection or reading a password."""
    owner, _, upstream = model_id.partition("/")
    if (not provider_catalog.MODEL.fullmatch(upstream)
            or any(part in ("", ".", "..") for part in upstream.split("/"))):
        raise ValueError
    if provider.api:
        api, base = provider_catalog.provider_base(provider)
    elif owner in {"azure", "opencode-go"}:
        from flow_harness.model.catalog import model_facts
        facts = model_facts(model_id)
        api = facts.api if facts and facts.api else None
        if owner == "azure":
            from flow_harness.model.providers.azure import openai_base
            host = urlsplit(base).hostname or ""
            if not host.endswith((".openai.azure.com", ".services.ai.azure.com", ".cognitiveservices.azure.com")):
                raise ValueError
            if api == "anthropic_messages":
                # Never rewrite an approved key's host to a second Azure service.
                if not host.endswith(".services.ai.azure.com"):
                    raise ValueError
                base = "https://" + host + "/anthropic/v1"
            else:
                base = openai_base(base)
        else:
            from flow_harness.model.providers.opencode import INFERENCE_URL
            api = api or "chat_completions"
            if base and urlsplit(base).hostname != urlsplit(INFERENCE_URL).hostname:
                raise ValueError
            base = base or INFERENCE_URL + {"anthropic_messages":"/anthropic/v1", "gemini":"/google/v1beta"}.get(api, "/openai/v1")
    elif owner == "grove":
        from flow_harness.model.providers.grove import is_claude
        api, base = (("anthropic_messages", base+"/anthropic/v1") if is_claude(model_id)
                     else ("chat_completions", base+"/openai/v1"))
    elif owner in {"custom_openai", "litellm_proxy", "ollama", "ollama_chat"}:
        from flow_harness.model.providers.builtin import provider_address
        api, base = provider_address(model_id, None, base)
    else:
        from flow_harness.model.discovery import MODEL_ENDPOINTS
        api, base = provider_catalog.provider_base(provider)
        trusted = urlsplit(MODEL_ENDPOINTS[owner]).hostname
        host = urlsplit(base).hostname
        if host != trusted and not (owner == "openai" and host and host.endswith("."+trusted)):
            raise ValueError
    if api == "gemini":
        name = upstream.removeprefix("models/")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", name):
            raise ValueError
        path = "/models/" + name + ":generateContent"
    else:
        path = SUFFIX[api]
    url = base.removesuffix(path) + path
    parsed = urlsplit(url)
    if (not re.fullmatch(r"https://[a-zA-Z0-9.:_~/\-]+", url) or not parsed.hostname
            or not provider_catalog.HOST.fullmatch(parsed.hostname) or "//" in parsed.path
            or any(part in (".", "..") for part in parsed.path.split("/"))):
        raise ValueError
    return api, url


def _request(route, instructions, prompt, limit, tools):
    api, model, key = route["api"], route.get("deployment") or route["model"], route["key"]
    if type(limit) is not int or limit <= 0:
        raise ValueError
    headers = {"Content-Type":"application/json"}
    if key:
        if not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,4096}", key):
            raise ValueError
        if api == "anthropic_messages":
            headers.update({"x-api-key":key, "anthropic-version":"2023-06-01"})
        elif api == "gemini":
            headers["x-goog-api-key"] = key
        elif route["provider"] == "azure":
            headers["api-key"] = key
        else:
            headers["Authorization"] = "Bearer " + key
    elif not route["custom"] or api in ("anthropic_messages", "gemini"):
        raise ValueError
    if route["provider"] == "opencode-go":
        headers["x-opencode-session"] = uuid.uuid4().hex

    functions = [entry["function"] for entry in tools or []]
    if api == "chat_completions":
        body = dict(model=model, messages=[dict(role="system", content=instructions), dict(role="user", content=prompt)])
        body["max_completion_tokens" if route["provider"] in ("grove","azure") else "max_tokens"] = limit
        if tools:
            body.update(tools=tools, tool_choice="auto", parallel_tool_calls=False)
    elif api == "responses":
        body = dict(model=model, instructions=instructions, input=prompt, store=False, max_output_tokens=limit)
        if tools:
            body.update(tools=[dict(type="function", name=f["name"], description=f.get("description", ""),
                                    parameters=f["parameters"], strict=False) for f in functions],
                        tool_choice="auto", parallel_tool_calls=False)
    elif api == "anthropic_messages":
        body = dict(model=model, system=instructions, messages=[dict(role="user", content=prompt)], max_tokens=limit)
        if tools:
            body.update(tools=[dict(name=f["name"], description=f.get("description", ""),
                                    input_schema=f["parameters"]) for f in functions],
                        tool_choice={"type":"auto", "disable_parallel_tool_use":True})
    elif api == "gemini":
        body = dict(systemInstruction={"parts":[{"text":instructions}]},
                    contents=[{"role":"user", "parts":[{"text":prompt}]}], generationConfig={"maxOutputTokens":limit})
        if tools:
            body["tools"] = [{"functionDeclarations":[dict(name=f["name"], description=f.get("description", ""),
                                                           parametersJsonSchema=f["parameters"]) for f in functions]}]
    else:
        raise ValueError
    return headers, json.dumps(body, ensure_ascii=False, allow_nan=False).encode()


def _usage(api, data, limit):
    usage = data.get("usageMetadata" if api == "gemini" else "usage")
    if not isinstance(usage,dict):
        return {}
    def count(key, default=None):
        n = usage.get(key, default)
        if type(n) is not int or n < 0:
            raise ValueError
        return n
    try:
        if api == "gemini":
            prompt = count("promptTokenCount")
            output = count("candidatesTokenCount") + count("thoughtsTokenCount", 0)
            total = count("totalTokenCount")
        elif api == "anthropic_messages":
            prompt = count("input_tokens") + count("cache_read_input_tokens", 0) + count("cache_creation_input_tokens", 0)
            output = count("output_tokens")
            total = count("total_tokens", prompt + output)
        else:
            chat = api == "chat_completions"
            prompt = count("prompt_tokens" if chat else "input_tokens")
            output = count("completion_tokens" if chat else "output_tokens")
            total = count("total_tokens")
    except ValueError:
        return {}
    return {"prompt":prompt, "total":total} if prompt > 0 and 0 < output <= limit and prompt + output == total else {}


def _message(api, data):
    if data.get("error"):
        raise ValueError
    if api == "chat_completions":
        choice, = data["choices"]
        if choice.get("finish_reason") not in (None, "stop", "tool_calls"):
            raise ValueError
        return choice["message"]

    texts, calls = [], []
    def function(name, args):
        if not isinstance(args, str):
            args = json.dumps(args, allow_nan=False)
        calls.append({"type":"function", "function":{"name":name, "arguments":args}})

    if api == "responses":
        if data.get("status", "completed") != "completed" or data.get("incomplete_details"):
            raise ValueError
        for item in data["output"]:
            if item["type"] == "function_call":
                function(item["name"], item["arguments"])
            elif item["type"] == "message" and item.get("role","assistant") == "assistant":
                for part in item["content"]:
                    if part["type"] != "output_text":
                        raise ValueError
                    texts.append(part["text"])
            elif item["type"] != "reasoning":
                raise ValueError
    elif api == "anthropic_messages":
        if data.get("stop_reason") not in (None, "end_turn", "stop_sequence", "tool_use"):
            raise ValueError
        for block in data["content"]:
            if block["type"] == "tool_use":
                if not isinstance(block["input"],dict):
                    raise ValueError
                function(block["name"], block["input"])
            elif block["type"] == "text":
                texts.append(block["text"])
            elif block["type"] not in ("thinking", "redacted_thinking"):
                raise ValueError
    elif api == "gemini":
        candidate, = data["candidates"]
        if candidate.get("finishReason") not in (None,"STOP"):
            raise ValueError
        for part in candidate["content"]["parts"]:
            if part.get("thought"):
                continue
            if "functionCall" in part:
                call = part["functionCall"]
                if not isinstance(call.get("args",{}),dict):
                    raise ValueError
                function(call["name"], call.get("args",{}))
            elif "text" in part:
                texts.append(part["text"])
            else:
                raise ValueError
    return {"content":"".join(texts), "tool_calls":calls}


def complete(config, instructions, prompt, limit, *, tools=None, chat_usage=None):
    from muster_enterprise.assigned_models import check_route, transport
    try:
        # Recheck before DNS, again before resolving a key, and after an in-flight call.
        check_route(config)
        endpoint_info = provider_catalog.destination(config["url"])
        route = transport(config)
        headers, body = _request(route, instructions, prompt, limit, tools)
        data = provider_catalog.request_json(endpoint_info, "POST", headers, body, timeout=27)
        check_route(config)
        message = _message(route["api"], data)
        if message.get("tool_calls"):
            if not tools:
                raise ValueError
            from muster_enterprise.flow_chat import parse
            reply = parse(message, tools)
        else:
            reply = message["content"].strip()
            if not reply:
                raise ValueError
        if route["key"] and route["key"] in (reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False)):
            raise ValueError
        if chat_usage is not None:
            chat_usage.update(_usage(route["api"], data, limit))
        return reply
    except Exception as exc:
        # Never return an upstream body, request headers or transport exception to chat. Keep only the
        # HTTP status or timeout, so background work can tell a temporary outage from a refusal.
        from muster_enterprise.agent import provider_error
        raise provider_error(exc, UNAVAILABLE) from None
