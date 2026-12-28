"""项目故事角色与制作角色的对应。"""
from uuid import UUID

from fastapi import APIRouter, Depends

from app.api.tenant import get_tenant_db
from app.core.tenant_access import TenantAsyncSession
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.role_casting import CastingChange, CastingPosition, PlanCastingSuggestion, RoleCasting
from app.services.chapters import default_adoption
from app.services.studio import role_casting

router = APIRouter(prefix="/projects/{project_id}/role-casting")


@router.post("/resolve", operation_id="resolveRoleCasting")
async def resolve(project_id: str, body: CastingPosition,
                  db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[RoleCasting]:
    """核对所选位置的项目关联和现值，不改变方案。"""
    return success_response(await role_casting.resolve(db, project_id, body))


@router.get("/preview", operation_id="previewPlanCasting")
async def preview(project_id: str, chapter_id: str,
                  db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[dict[str, PlanCastingSuggestion]]:
    """预览新方案可沿用的项目默认选角及待核对项。"""
    return success_response(await default_adoption.preview(db, project_id, chapter_id))


@router.get("/{identity_id}", operation_id="readRoleCasting")
async def read(project_id: str, identity_id: UUID, role_id: str | None = None,
               db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[RoleCasting]:
    """独立读取某一项目故事角色的候选和默认。"""
    return success_response(await role_casting.read(db, project_id, identity_id, role_id))


@router.put("", operation_id="saveRoleCasting")
async def save(project_id: str, body: CastingChange,
               db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> ApiResponse[RoleCasting]:
    """追加候选或明确设置默认，不替换其他阶段或方案。"""
    return success_response(await role_casting.resolve(db, project_id, body, write=True))
