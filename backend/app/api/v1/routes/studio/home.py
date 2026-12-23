"""首页摘要接口。"""
from fastapi import APIRouter, Depends

from app.api.tenant import get_tenant_db
from app.core.tenant_access import TenantAsyncSession
from app.schemas.common import ApiResponse, success_response
from app.schemas.studio.home import HomeRecentAsset, HomeRecentCanvas
from app.services.studio.home import recent_assets, recent_canvases

router = APIRouter()


@router.get("/recent-canvases", operation_id="home_recent_canvases")
async def get_recent_canvases(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[HomeRecentCanvas]]:
    """展示最近保存的三张画布。"""
    return success_response(await recent_canvases(db))


@router.get("/recent-assets", operation_id="home_recent_assets")
async def get_recent_assets(
    db: TenantAsyncSession = Depends(get_tenant_db, scope="function"),
) -> ApiResponse[list[HomeRecentAsset]]:
    """展示资产库中档案更新时间最近的六项资产。"""
    return success_response(await recent_assets(db))
