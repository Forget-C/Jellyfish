"""可信领取与提交共用的操作范围。"""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field


Identifier = Annotated[str, Field(pattern=r"\S")]


class OperationReference(BaseModel):
    """业务入口核准的引用与提交引用使用相同约束。"""

    model_config = ConfigDict(
        frozen=True, strict=True, extra="forbid",
        hide_input_in_errors=True, allow_inf_nan=False,
    )
    operation_key: Identifier
    operation_version: int = Field(gt=0)


class AuthorizedScope(OperationReference):
    """按请求提供的已授权范围，业务另行持有智能操作归属与累计。"""

    tenant_id: Identifier
    user_id: Identifier
    source: Identifier
    target: Identifier
    project_id: Identifier | None = None
    expected_revision: Identifier | None = None
