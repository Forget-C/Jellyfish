"""供应商适配器和模型调用方共享的接口。"""

from __future__ import annotations

from dataclasses import dataclass, field
from collections.abc import AsyncGenerator, Awaitable, Callable
from typing import Any, Literal, Protocol, TypedDict, NotRequired, runtime_checkable

from app.core.contracts.model_catalog import ProviderModelCatalog


DeliveryFailure = Literal["unsent", "unknown", "partial", "sent", "failed", "rate_limited", "unavailable"]


@dataclass(frozen=True, slots=True)
class ModelProviderConfig:
    """绑定适配器所用的服务地址、凭据和逐次发送授权。

    authorize 接收最终请求体，抛错时禁止发送。返回 None 表示只校验资格，
    返回异步回执函数表示本次已预占，禁止自动重试，须交回响应或投递状态。
    仅能证明请求未发出时报告 unsent，无法判定是否送达时报告 unknown。
    结算失败或状态未知须保留待核实调用，不得自行重发。
    """

    provider: str
    api_key: str = field(repr=False)
    base_url: str | None = None
    authorize: Callable[
        [dict[str, Any]], Awaitable[Callable[[ProviderChatResult | DeliveryFailure], Awaitable[None]] | None]
    ] | None = field(default=None, repr=False)


class DispatchStopped(Exception):
    """受控调用已停止，禁止框架自动切换为普通格式。"""


class ModelProviderConfigurationError(ValueError):
    """供应商配置无法用于选定的操作。"""


class UnsupportedModelInput(ModelProviderConfigurationError):
    """所选供应商协议无法传输本次输入。"""


class ModelProvider(Protocol):
    """模型供应商面向调用方提供的异步操作。"""

    async def list_models(self) -> ProviderModelCatalog:
        """查询配置对应的模型目录和来源。"""


class ProviderChatMessage(TypedDict):
    """支持多模态内容和工具调用 ID 的对话消息。"""

    role: Literal["system", "developer", "user", "assistant", "tool"]
    content: str | list[dict[str, Any]] | None
    tool_calls: NotRequired[list[dict[str, Any]]]
    response_id: NotRequired[str]
    tool_call_id: NotRequired[str]
    name: NotRequired[str]


@dataclass(frozen=True, slots=True)
class ProviderChatResult:
    """模型对话的完整回复，保留各候选以及供应商提供的用量。"""

    choices: list[ProviderChatEvent]
    usage: dict[str, Any] | None


@dataclass(frozen=True, slots=True)
class ProviderChatEvent:
    """一项原生对话增量、终止事件或可见调用失败。"""

    kind: Literal["delta", "completed", "error"]
    choice: int = 0
    text: str = ""
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    finish_reason: str | None = None
    usage: dict[str, Any] | None = None
    error: str | None = None
    response_id: str | None = None
    http_status: int | None = None


class ProviderStreamStatusError(RuntimeError):
    """保留流式 HTTP 拒绝状态，避免携带原始地址、请求或响应正文。"""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code


@runtime_checkable
class TextModelProvider(Protocol):
    """通过当前配置调用已选定的文本模型。"""

    async def invoke(
        self, messages: list[ProviderChatMessage], *, options: dict[str, Any] | None = None,
    ) -> ProviderChatResult:
        """取得完整结果。"""

    def stream(
        self, messages: list[ProviderChatMessage], *, options: dict[str, Any] | None = None,
    ) -> AsyncGenerator[ProviderChatEvent, None]:
        """逐项交付供应商的原生增量。"""
