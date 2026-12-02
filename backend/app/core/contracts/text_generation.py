"""文本生成的强类型输入契约。"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.task import validate_public_text_field


class TextChatMessage(BaseModel):
    """单轮文本聊天的有序消息；不以空 prompt 伪造聊天上下文。"""

    model_config = ConfigDict(extra="forbid")

    role: Literal["system", "user", "assistant"]
    content: str = Field(min_length=1)
    sequence: int = Field(ge=1)


class TextChatInput(BaseModel):
    """文本聊天 operation 的输入。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["text_chat"] = "text_chat"
    messages: list[TextChatMessage] = Field(min_length=1)


class TextChatOutput(BaseModel):
    """Final output of a text generation task."""

    text: str
    model_id: str


TEXT_CHAT_PUBLIC_FIELD = "text"
validate_public_text_field(TextChatOutput, TEXT_CHAT_PUBLIC_FIELD)
