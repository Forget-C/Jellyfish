"""历史补选入口保留请求契约，核权后在任何复制或旧回执查找前拒写。"""
from app.core.tenant_access import TenantAsyncSession
from app.services.studio.character_looks import require_character
from app.services.studio.entity_images import require_image_writable


async def choose_profile_image(db: TenantAsyncSession, character_id: str):
    await require_character(db, character_id, write=True)
    require_image_writable("character")
