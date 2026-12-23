"""只读当前用户。"""

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel

from app.api.identity import current_principal
from app.core.identity import Principal, UserId
from app.schemas.common import ApiResponse, success_response

router = APIRouter()


class CurrentUser(BaseModel):
    """仅供界面展示及区分暂存归属，不能作为授权依据。"""

    user_id: UserId
    display_name: str
    tenant_id: str
    is_tenant_admin: bool


@router.get("/me", operation_id="getCurrentUser")
async def get_current_user(
    response: Response, principal: Principal = Depends(current_principal),
) -> ApiResponse[CurrentUser]:
    """返回当前用户和本租户成员展示信息。"""
    response.headers["Cache-Control"] = "no-store"
    return success_response(CurrentUser(
        user_id=principal.user.user_id,
        display_name=principal.user.display_name,
        tenant_id=principal.membership.tenant_id,
        is_tenant_admin=principal.membership.is_tenant_admin,
    ))
