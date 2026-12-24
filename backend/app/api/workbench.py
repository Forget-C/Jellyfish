"""场次工作台与分镜方案共用的章节入口。"""

from fastapi import Depends, HTTPException

from app.api.tenant import get_tenant_db
from app.core.permissions import Action
from app.core.tenant_access import TenantAsyncSession
from app.services.studio.project_access import require_chapter, require_project


def workbench_db(action: Action, *, detail=False):
    """先按真实章节核权，再对照导航项目，明细仍由领域服务核实。"""
    async def authorize(project_id: str, chapter_id: str,
                        db: TenantAsyncSession = Depends(get_tenant_db, scope="function")) -> TenantAsyncSession:
        chapter = await require_chapter(db, chapter_id, action, lock=action != "read")
        if chapter.project_id != project_id:
            if detail:
                raise HTTPException(404, "未找到该对象")
            raise HTTPException(422, "章节不属于当前项目")
        # 能改章节原文不代表可读写关联的项目制作资料。
        await require_project(db, chapter.project_id, action)
        return db

    return authorize
