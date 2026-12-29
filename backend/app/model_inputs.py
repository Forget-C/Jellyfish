"""Bounded projections of approved development inputs. Opaque fields stay at source."""

import json
import re

KNOWN_TOOLS = ("event_progress", "edit_event", "submit_events", "read_canvas", "load_canvas_skill", "delegate_canvas_tasks",
               "search_source", "submit_facts", "identity_clues", "preview_canvas_changes", "ask_canvas_question",
               "simplify_script", "submit_analysis_task", "read_tool_result", "inspect_artifact")


def approved_call_id(value):
    return isinstance(value, str) and (value in KNOWN_TOOLS or bool(re.fullmatch(r"call_[0-9]{1,16}", value)))


def approved_prose(value):
    """Accept only plain Chinese prose. Omit the entire field for mixed content."""
    return isinstance(value, str) and len(value) <= 131072 and bool(
        re.fullmatch(r"[一-鿿，。！？、：“”‘’（）《》…—；\n #]*", value)
    )


def _item(span, message):
    kind = message.get("type")
    if kind in ("function_call", "function_call_output"):
        item = {"type": kind}
        identifier = message.get("call_id")
        if approved_call_id(identifier):
            item["call_id"] = identifier
        if kind == "function_call":
            if message.get("name") in KNOWN_TOOLS:
                item["name"] = message["name"]
            if message.get("arguments") == "{}":
                item["arguments"] = "{}"
            return item
        key = "output"
    else:
        role = message.get("role")
        if role not in ("system", "human", "user", "ai", "assistant", "tool", "developer"):
            return {}
        item = {"role": role}
        if role == "tool" and approved_call_id(message.get("tool_call_id")):
            item["tool_call_id"] = message["tool_call_id"]
        calls = message.get("tool_calls")
        if role == "assistant" and isinstance(calls, list) and 0 < len(calls) <= 16:
            safe_calls = []
            for call in calls:
                if not isinstance(call, dict) or not approved_call_id(call.get("id")):
                    break
                function = call.get("function")
                if not isinstance(function, dict) or function.get("name") not in KNOWN_TOOLS:
                    break
                if call.get("type") != "function":
                    break
                declaration = {"name": function["name"]}
                if function.get("arguments") == "{}":
                    declaration["arguments"] = "{}"
                if len(function) != len(declaration) or len(call) != 3:
                    span.set_attribute("input.omitted", True)
                safe_calls.append({"id": call["id"], "type": "function", "function": declaration})
            else:
                item["tool_calls"] = safe_calls
        key = "content"
    if approved_prose(message.get(key)):
        item[key] = message[key]
    return item


def _ordered(span, key, messages):
    if not isinstance(messages, list):
        span.set_attribute("input.omitted", True)
        return
    values = []
    size = 2
    for message in messages[:64]:
        if not isinstance(message, dict):
            break
        item = _item(span, message)
        if len(item) != len(message):
            span.set_attribute("input.omitted", True)
        if "tool_call_id" in item and "content" not in item and isinstance(message.get("content"), str):
            item["characters"] = len(message["content"])
        value = json.dumps(item, ensure_ascii=False)
        size += len(value) + 1
        if size > 131072:
            break
        values.append(value)
    if len(values) != len(messages):
        span.set_attribute("input.omitted", True)
    span.set_attribute(key, "[" + ",".join(values) + "]")


def framework_inputs(span, batch):
    """Read only the role and text fields of one synchronous chat request."""
    if len(batch) == 1 and len(batch[0]) <= 64:
        _ordered(span, "framework.messages", [
            {"role": m.type, "content": m.content} for m in batch[0]
        ])
    else:
        span.set_attribute("input.omitted", True)


def adapted_inputs(span, body):
    """Read adapted fields before transport. No HTTP payload, metadata or remote history."""
    _ordered(span, "input.value", body.get("messages", body.get("input")))
    if "previous_response_id" in body:
        span.set_attribute("model.remote_continuation", True)
    text = body.get("text")
    fmt = body.get("response_format", text.get("format") if isinstance(text, dict) else None)
    if isinstance(fmt, dict) and fmt.get("type") in ("json_object", "json_schema", "text"):
        span.set_attribute("model.output_format", fmt["type"])
    tools = body.get("tools")
    if not tools:
        return
    if not isinstance(tools, list) or len(tools) > 16:
        span.set_attribute("input.omitted", True)
        return
    for index, tool in enumerate(tools):
        function = tool.get("function", tool) if isinstance(tool, dict) else None
        if not isinstance(function, dict) or tool.get("type") != "function" or function.get("name") not in KNOWN_TOOLS:
            span.set_attribute("input.omitted", True)
            continue
        schema = {"name": function["name"]}
        if approved_prose(function.get("description")):
            schema["description"] = function["description"]
        if function.get("parameters") == {"type": "object", "properties": {}}:
            schema["parameters"] = {"type": "object", "properties": {}}
        if len(schema) != len(function) - int("type" in function):
            span.set_attribute("input.omitted", True)
        definition = {"function": schema} if "function" in tool else schema
        definition["type"] = "function"
        span.set_attribute(f"llm.tools.{index}.tool.json_schema", json.dumps(definition, ensure_ascii=False))
