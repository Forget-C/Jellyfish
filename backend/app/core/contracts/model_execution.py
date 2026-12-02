"""The fixed, credential-free basis of a task model invocation."""

from typing import Any

from pydantic import BaseModel


class ModelExecutionBasis(BaseModel):
    """经受理的模型身份、路由及影响产出的参数。"""

    model_id: str
    model_name: str
    provider_id: str
    provider_key: str
    base_url: str | None
    model_params: dict[str, Any]
    capability_profile: dict[str, Any] | None = None
