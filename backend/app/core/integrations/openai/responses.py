"""在同一文本供应商契约下映射 Responses 输入、输出和增量事件。"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

import httpx
from httpx_sse import EventSource, SSEError

from app.core.contracts.model_provider import UnsupportedModelInput, ProviderChatEvent, ProviderChatResult
from app.core.integrations.openai.chat import OpenAIConnection, collect_tool_calls, notify_observer, settle_cancelled


def _inputs(messages):
    """工具调用及结果是独立输入项，通过 call_id 关联。"""
    for message in messages:
        content = message["content"]
        role = message["role"]
        if role == "tool":
            yield {"type": "function_call_output", "call_id": message["tool_call_id"], "output": content}
            continue
        if isinstance(content, list):
            parts = []
            for block in content:
                if block["type"] == "text":
                    parts.append({"type": "output_text" if role == "assistant" else "input_text", "text": block["text"]})
                elif block["type"] == "image_url":
                    image = block["image_url"]
                    parts.append({"type": "input_image", "image_url": image["url"], "detail": image.get("detail", "auto")})
                elif block["type"] in {"video_url", "audio_url", "input_audio"}:
                    raise UnsupportedModelInput(f"Input {block['type']} requires the Chat Completions adapter")
                else:
                    parts.append(block)
            content = parts
        if content or not message.get("tool_calls"):
            yield {"role": role, "content": content or ""}
        for call in message.get("tool_calls", []):
            yield {"type": "function_call", "call_id": call["id"], **call["function"]}


def _tool(tool):
    return {"type": "function", **tool["function"]} if "function" in tool else tool


def _usage(response):
    usage = response.get("usage")
    if usage:
        return {**usage, "prompt_tokens": usage.get("input_tokens"), "completion_tokens": usage.get("output_tokens")}
    return None


def _call(item):
    return {"id": item["call_id"], "type": "function",
            "function": {"name": item["name"], "arguments": item.get("arguments", "")}}


def _finish_reason(response, has_calls):
    if any(block.get("type") == "refusal" for item in response.get("output", [])
           if item["type"] == "message" for block in item["content"]):
        return "refusal"
    if response.get("status") == "incomplete":
        reason = (response.get("incomplete_details") or {}).get("reason")
        return "length" if reason == "max_output_tokens" else reason or "incomplete"
    return "tool_calls" if has_calls else "stop"


class OpenAIResponses(OpenAIConnection):
    """共享连接配置，使用 Responses 的消息格式与终止事件。"""

    endpoint = "responses"

    def _payload(self, messages, options, *, stream):
        body = self._request_body(options, stream)
        if body.pop("use_previous_response_id", False):
            for index in range(len(messages) - 1, -1, -1):
                message = messages[index]
                if message["role"] == "assistant" and (response_id := message.get("response_id", "")).startswith("resp_"):
                    body["previous_response_id"] = response_id
                    messages = messages[index + 1:]
                    break
        body["input"] = list(_inputs(messages))
        body.pop("stream_options", None)
        body.pop("output_version", None)
        for key in ("max_tokens", "max_completion_tokens"):
            if key in body:
                body["max_output_tokens"] = body.pop(key)
        if "reasoning_effort" in body:
            body["reasoning"] = {"effort": body.pop("reasoning_effort"), **(body.get("reasoning") or {})}
        if self._model.startswith("gpt-5") and "chat" not in self._model and (body.get("reasoning") or {}).get("effort") != "none":
            body.pop("temperature", None)
        if "response_format" in body:
            fmt = body.pop("response_format")
            body["text"] = {**body.get("text", {}), "format": {"type": fmt["type"], **fmt.get("json_schema", {})}}
        if "tools" in body:
            body["tools"] = [_tool(tool) for tool in body["tools"]]
        if isinstance(body.get("tool_choice"), dict):
            body["tool_choice"] = _tool(body["tool_choice"])
        return body

    @asynccontextmanager
    async def _request(self, body):
        """仅在收到成功响应头之前重试，已消费的流不会重放。"""
        async with self._client_factory() as client:
            for attempt in range(self._max_retries + 1):
                request = client.build_request("POST", self._url, headers=self._headers, params=self._query, json=body)
                receipt = await self._authorize(body) if self._authorize else None
                if receipt and not body["stream"]:
                    response = await self._receive(client, request, receipt)
                    break
                try:
                    response = await client.send(request, stream=True)
                except httpx.TransportError:
                    if receipt:
                        await receipt("unknown")
                    if receipt or attempt >= self._max_retries:
                        raise
                else:
                    retry = response.status_code in (408, 409, 429) or response.status_code >= 500
                    if receipt or not retry or attempt >= self._max_retries:
                        break
                    await response.aclose()
                await asyncio.sleep(min(0.5 * 2 ** min(attempt, 4), 8))
            try:
                if receipt and body["stream"] and response.is_error:
                    await receipt("rate_limited" if response.status_code == 429 else "failed")
                response.raise_for_status()
                yield response, receipt
            finally:
                await response.aclose()

    async def _invoke(self, messages, options, observe):
        body = self._payload(messages, options, stream=False)
        notify_observer(observe, body=body)
        async with self._request(body) as (raw, receipt):
            await raw.aread()
        try:
            response = raw.json()
            usage = _usage(response)
            if response.get("status") in ("completed", "incomplete"):
                calls = [_call(item) for item in response["output"] if item["type"] == "function_call"]
                content = "".join(block.get("text") or block.get("refusal", "") for item in response["output"]
                                  if item["type"] == "message" for block in item["content"])
                choice = ProviderChatEvent("completed", text=content, tool_calls=calls,
                                           finish_reason=_finish_reason(response, bool(calls)),
                                           response_id=response.get("id"))
            else:
                reason = "cancelled" if response.get("status") == "cancelled" else "failed"
                choice = ProviderChatEvent("completed", finish_reason=reason)
        except (ValueError, KeyError, TypeError, AttributeError):
            if receipt:
                await receipt("failed")
            raise
        result = ProviderChatResult([choice], usage)
        notify_observer(observe, response=response, result=result)
        if receipt:
            await receipt(result)
        if choice.finish_reason in ("failed", "cancelled"):
            raise ValueError("Responses request did not produce a result")
        return result

    async def _stream(self, messages, options, observe):
        body = self._payload(messages, options, stream=True)
        notify_observer(observe, body=body)
        has_calls = refused = False
        parts = []
        calls = {}
        receipt = None
        try:
            async with self._request(body) as (response, receipt):
                async for frame in EventSource(response).aiter_sse():
                    event = frame.json()
                    kind = event["type"]
                    if kind in ("response.output_text.delta", "response.refusal.delta"):
                        refused |= kind == "response.refusal.delta"
                        if receipt:
                            parts.append(event["delta"])
                        yield ProviderChatEvent("delta", text=event["delta"])
                    elif kind == "response.output_item.added" and event["item"]["type"] == "function_call":
                        has_calls = True
                        fragments = [{"index": event["output_index"], **_call(event["item"])}]
                        if receipt:
                            collect_tool_calls(calls, fragments)
                        yield ProviderChatEvent("delta", tool_calls=fragments)
                    elif kind == "response.function_call_arguments.delta":
                        fragments = [{"index": event["output_index"], "function": {"arguments": event["delta"]}}]
                        if receipt:
                            collect_tool_calls(calls, fragments)
                        yield ProviderChatEvent("delta", tool_calls=fragments)
                    elif kind in ("response.completed", "response.incomplete"):
                        reason = _finish_reason(event["response"], has_calls)
                        if refused:
                            reason = "refusal"
                        elif kind == "response.incomplete" and reason in ("stop", "tool_calls"):
                            reason = "incomplete"
                        if receipt:
                            choice = ProviderChatEvent("completed", text="".join(parts), finish_reason=reason,
                                                       tool_calls=list(calls.values()), response_id=event["response"].get("id"))
                            finish, receipt = receipt, None
                            await finish(ProviderChatResult([choice], _usage(event["response"])))
                        yield ProviderChatEvent("completed", finish_reason=reason, usage=_usage(event["response"]),
                                                response_id=event["response"].get("id"))
                        return
                    elif kind in ("response.failed", "response.cancelled", "error"):
                        if receipt:
                            finish, receipt = receipt, None
                            await finish("failed")
                        yield ProviderChatEvent("error", error="Provider reported a Responses error")
                        return
        except asyncio.CancelledError as cancelled:
            if receipt:
                await settle_cancelled(receipt, "partial" if parts or has_calls else "sent", cancelled)
            raise
        except (httpx.HTTPError, SSEError, KeyError, TypeError, ValueError) as exc:
            if observe and isinstance(exc, httpx.TimeoutException):
                notify_observer(observe, timeout=True)
            if receipt:
                await receipt("partial" if parts or has_calls else "sent")
            yield ProviderChatEvent("error", error="Provider Responses stream could not be read")
            return
        if receipt:
            await receipt("partial" if parts or has_calls else "sent")
        yield ProviderChatEvent("error", error="Provider Responses stream ended without a result")
