"""OpenAI 兼容的 Chat Completions 文本操作。"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator, Callable
from contextlib import AbstractAsyncContextManager, AsyncExitStack, ExitStack, suppress
from typing import Any

import httpx
from httpx_sse import EventSource, SSEError

from app.core.contracts.model_provider import (
    ModelProviderConfig,
    ModelProviderConfigurationError,
    ProviderChatEvent,
    ProviderChatMessage,
    ProviderChatResult,
)


def notify_observer(observe, **fields):
    """采集失败时继续原请求与结算，业务异常和取消照常传播。"""
    if observe:
        with suppress(Exception):
            observe(**fields)


async def settle_cancelled(receipt, reason, cancelled):
    """业务回执可能在记账后抛出中断原因，保留异常链并让宿主继续取消。"""
    try:
        await receipt(reason)
    except Exception as error:
        raise cancelled from error


def collect_tool_calls(calls, fragments):
    """按输出序号组合回执，保留给流消费者的原始增量。"""
    for fragment in fragments:
        index = fragment.get("index", 0)
        call = calls.setdefault(index, {"type": "function", "function": {"name": "", "arguments": ""}})
        if fragment.get("id"):
            call["id"] = fragment["id"]
        function = fragment.get("function") or {}
        call["function"]["name"] += function.get("name") or ""
        call["function"]["arguments"] += function.get("arguments") or ""


class OpenAIConnection:
    """绑定文本模型与配置，并在每次异步调用期间管理 HTTP 连接。"""

    endpoint: str
    observe_call = None
    observe_stream = None

    def __init__(
        self,
        config: ModelProviderConfig,
        model: str,
        params: dict[str, Any],
        client_factory: Callable[[], AbstractAsyncContextManager[httpx.AsyncClient]],
    ) -> None:
        if not config.base_url:
            raise ModelProviderConfigurationError(f"Provider {config.provider} has no chat base URL")
        base = httpx.URL(config.base_url)
        root = str(base.copy_with(query=None, fragment=None)).rstrip("/")
        self._url = httpx.URL(f"{root}/{self.endpoint}").copy_with(query=base.query or None)
        self._model = model
        self._authorize = config.authorize
        self._client_factory = client_factory
        self._headers = {**(params.get("default_headers") or {}), "Authorization": f"Bearer {config.api_key}"}
        self._query = params.get("default_query")
        self._body = {
            key: value for key, value in params.items() if key not in {
                "default_headers", "default_query", "model_kwargs", "extra_body", "request_timeout",
                "timeout", "max_retries", "streaming", "use_responses_api", "stream_usage",
                "callbacks", "tags", "metadata", "verbose", "cache", "disable_streaming",
                "api_key", "openai_api_key", "openai_api_base", "base_url",
                "http_client", "http_async_client", "openai_organization", "organization", "openai_proxy",
            }
        }
        self._body.update(params.get("model_kwargs") or {})
        self._body.update(params.get("extra_body") or {})
        retries = params.get("max_retries")
        self._max_retries = 2 if retries is None else max(0, int(retries))
        self._stream_usage = bool(params.get("stream_usage"))
        organization = params.get("organization") or params.get("openai_organization")
        if organization:
            self._headers.setdefault("OpenAI-Organization", organization)

    @staticmethod
    async def _receive(client, request, receipt):
        """只有收到响应头才确知已发，未读完整时按实际接收字节保留事实。"""
        try:
            response = await client.send(request, stream=True, follow_redirects=False)
        except httpx.TransportError:
            await receipt("unknown")
            raise
        try:
            await response.aread()
        except httpx.HTTPError:
            await receipt("partial" if response.num_bytes_downloaded else "sent")
            raise
        finally:
            await response.aclose()
        if response.is_error:
            await receipt({429: "rate_limited", 503: "unavailable"}.get(response.status_code, "failed"))
        elif not response.is_success:
            await receipt("sent")
        return response

    def _request_body(self, options, stream):
        return {**self._body, **(options or {}), "model": self._model, "stream": stream}

    async def invoke(
        self, messages: list[ProviderChatMessage], *, options: dict[str, Any] | None = None,
    ) -> ProviderChatResult:
        """在一次完整调用内关联适配后的参数和所有传输尝试。"""
        if not self.observe_call:
            return await self._invoke(messages, options, None)
        scope = ExitStack()
        observe = None
        with suppress(Exception):
            observe = scope.enter_context(self.observe_call(self.endpoint))
        try:
            result = await self._invoke(messages, options, observe)
        except BaseException as error:
            with suppress(Exception):
                scope.__exit__(type(error), error, error.__traceback__)
            raise
        with suppress(Exception):
            scope.close()
        return result

    def stream(
        self, messages: list[ProviderChatMessage], *, options: dict[str, Any] | None = None,
    ) -> AsyncGenerator[ProviderChatEvent, None]:
        """按消费者拉取节奏执行，未启用观测时直接返回原生成器。"""
        if self.observe_stream:
            return self.observe_stream(self.endpoint, self._stream, messages, options)
        return self._stream(messages, options, None)

    async def _stream(self, messages, options, observe):
        raise NotImplementedError

    async def _invoke(self, messages, options, observe):
        raise NotImplementedError


class OpenAICompatibleChat(OpenAIConnection):
    """通过 Chat Completions 获取完整消息或流式事件。"""

    endpoint = "chat/completions"

    def _payload(
        self, messages: list[ProviderChatMessage], options: dict[str, Any] | None, *, stream: bool,
    ) -> dict[str, Any]:
        body = self._request_body(options, stream)
        body["messages"] = [{k: v for k, v in message.items() if k != "response_id"} for message in messages]
        if stream and self._stream_usage:
            body.setdefault("stream_options", {"include_usage": True})
        return body

    async def submit_once(self, messages: list[ProviderChatMessage], *, options=None) -> httpx.Response:
        """交付首次完整 HTTP 响应，供调用与连接诊断分别解释。"""
        response, _ = await self._submit(messages, options)
        return response

    async def _submit(self, messages, options, observe=None):
        async with self._client_factory() as client:
            body = self._payload(messages, options, stream=False)
            notify_observer(observe, body=body)
            receipt = await self._authorize(body) if self._authorize else None
            if receipt:
                # 仅限本地请求构建，进入 send 后没有响应也不能推断未发。
                try:
                    request = client.build_request("POST", self._url, headers=self._headers, params=self._query, json=body)
                except (ValueError, TypeError, httpx.InvalidURL):
                    await receipt("unsent")
                    raise
                response = await self._receive(client, request, receipt)
            else:
                response = await client.post(self._url, headers=self._headers, params=self._query, json=body)
            return response, receipt

    async def _invoke(self, messages, options, observe):
        response, receipt = await self._submit(messages, options, observe)
        response.raise_for_status()
        try:
            payload = response.json()
            result = ProviderChatResult(
                choices=[_choice(choice, streaming=False) for choice in payload["choices"]],
                usage=payload.get("usage"),
            )
        except (ValueError, KeyError, TypeError, AttributeError):
            if receipt:
                await receipt("failed")
            raise

        notify_observer(observe, response=payload, result=result)
        if receipt:
            await receipt(result)
        return result

    async def _stream(self, messages, options, observe):
        finished: dict[int, str | None] = {}
        seen: set[int] = set()
        declares_finish = False
        usage = None
        parts = []
        calls = {}
        body = self._payload(messages, options, stream=True)
        notify_observer(observe, body=body)
        receipt = await self._authorize(body) if self._authorize else None

        async def settle_interruption(reason):
            # 断流不等于完整输出。用量可能已在先前的单独数据帧实报。
            if usage:
                await receipt(ProviderChatResult([ProviderChatEvent("error", finish_reason=reason)], usage))
            else:
                await receipt(reason)

        failure = "unknown"
        status = None
        try:
            async with self._client_factory() as client, AsyncExitStack() as stack:
                # 只有本地构建失败可确证未发。进入 send 后即使没有响应也保留预占。
                headers = {**self._headers, "Accept": "text/event-stream", "Cache-Control": "no-store"}
                failure = "unsent"
                request = client.build_request("POST", self._url, headers=headers, params=self._query, json=body)
                failure = "unknown"
                response = await client.send(request, stream=True)
                stack.push_async_callback(response.aclose)
                source = EventSource(response)
                failure = "failed" if source.response.is_error else "sent"
                if source.response.status_code == 429:
                    failure = "rate_limited"
                if not source.response.is_success:
                    status = source.response.status_code
                source.response.raise_for_status()
                media_type = source.response.headers.get("content-type", "").split(";", 1)[0]
                if media_type in ("", "text/plain"):
                    source.response.headers["content-type"] = "text/event-stream"
                async for event in source.aiter_sse():
                    if event.data == "[DONE]":
                        for index in sorted(seen):
                            finished.setdefault(index, None)
                        break
                    if event.event == "error":
                        if receipt:
                            failure = "failed"
                            await settle_interruption(failure)
                        yield ProviderChatEvent(kind="error", error="Provider reported a stream error")
                        return
                    if not event.data:
                        continue
                    chunk = event.json()
                    if "error" in chunk:
                        if receipt:
                            failure = "failed"
                            await settle_interruption(failure)
                        yield ProviderChatEvent(kind="error", error="Provider reported a stream error")
                        return
                    if isinstance(report := chunk.get("usage"), dict) and report:
                        # 用量可跨片补报。只更新实报的字段，不相加多次累计快照。
                        usage = {**(usage or {}), **{k: v for k, v in report.items() if v is not None}}
                        notify_observer(observe, usage=usage)
                    for choice in chunk.get("choices") or []:
                        delta = _choice(choice, streaming=True)
                        failure = "partial"
                        seen.add(delta.choice)
                        declares_finish |= "finish_reason" in choice
                        if receipt and delta.choice == 0:
                            parts.append(delta.text)
                            collect_tool_calls(calls, delta.tool_calls)
                        if delta.text or delta.tool_calls:
                            yield delta
                        if delta.finish_reason and finished.get(delta.choice) != "refusal":
                            finished[delta.choice] = delta.finish_reason
        except asyncio.CancelledError as cancelled:
            # 用户停止时只确认已收到的响应及实报用量，未回报的部分继续占用。
            if receipt and failure in ("sent", "partial"):
                await settle_cancelled(settle_interruption, failure, cancelled)
            raise
        except (httpx.HTTPError, httpx.InvalidURL, SSEError, ValueError, TypeError, AttributeError) as exc:
            if observe and isinstance(exc, httpx.TimeoutException):
                notify_observer(observe, timeout=True)
            if receipt:
                await settle_interruption(failure)
            yield ProviderChatEvent(kind="error", error="Provider stream could not be read", http_status=status)
            return

        if receipt:
            # 旧协议只有 [DONE]。模型声明终止字段后，空值仍表示生成中。
            if set(finished) != {0} or seen != {0} or (declares_finish and not finished[0]):
                await settle_interruption(failure)
            else:
                choice = ProviderChatEvent("completed", text="".join(parts), finish_reason=finished[0] or "stop",
                                           tool_calls=list(calls.values()))
                await receipt(ProviderChatResult([choice], usage))
        if not finished:
            yield ProviderChatEvent(kind="error", error="Provider stream ended without a result")
            return
        for choice_index, reason in finished.items():
            yield ProviderChatEvent(kind="completed", choice=choice_index, finish_reason=reason, usage=usage)


def _choice(choice: dict[str, Any], *, streaming: bool) -> ProviderChatEvent:
    message = choice.get("delta" if streaming else "message") or {}
    return ProviderChatEvent(
        kind="delta" if streaming else "completed",
        choice=choice.get("index", 0),
        text=message.get("content") or "",
        tool_calls=message.get("tool_calls") or [],
        finish_reason="refusal" if message.get("refusal") else choice.get("finish_reason"),
    )
