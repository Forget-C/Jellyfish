"""整本小说导入。

两个接口刻意分开：

- ``/novels/preview`` 只解析不落库，前端据此让用户确认切分是否正确；
- ``/novels/import`` 解析并批量建章，可同时新建项目。

这样前端不需要把"解析规则"复制一份到浏览器，也不用心疼试错成本。
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_db
from app.models.studio import Project
from app.schemas.common import ApiResponse, created_response, success_response
from app.schemas.studio.novel_import import (
    NovelImportRead,
    NovelImportRequest,
    NovelPreviewRead,
    NovelPreviewRequest,
)
from app.services.common import (
    create_and_refresh,
    entity_already_exists,
    entity_not_found,
    ensure_not_exists,
    require_entity,
)
from app.services.studio.novel_import import (
    build_preview,
    import_chapters,
    normalize_text,
    split_novel,
)

router = APIRouter()


@router.post(
    "/preview",
    response_model=ApiResponse[NovelPreviewRead],
    summary="解析小说并预览章节切分",
)
async def preview_novel(body: NovelPreviewRequest) -> ApiResponse[NovelPreviewRead]:
    """只做切分，不写库。供前端在导入前确认章节数与标题。"""
    text = normalize_text(body.text)
    chapters, strategy = split_novel(text, chunk_lines=body.chunk_lines, min_lines=body.min_lines)
    payload = build_preview(chapters, strategy, len(text))
    return success_response(NovelPreviewRead.model_validate(payload))


@router.post(
    "/import",
    response_model=ApiResponse[NovelImportRead],
    status_code=status.HTTP_201_CREATED,
    summary="导入整本小说并批量创建章节",
)
async def import_novel(body: NovelImportRequest, db: AsyncSession = Depends(get_db)) -> ApiResponse[NovelImportRead]:
    """切分全文并批量建章。

    支持两种目标，均在本次请求的事务内完成：

    - ``project_id``：导入到已有项目，章节序号接在该项目已有章节之后；
    - ``project``：同时新建项目与章节，避免"建完立刻导入"踩到提交窗口。
    """
    if body.project is not None:
        await ensure_not_exists(
            db,
            Project,
            body.project.id,
            detail=entity_already_exists("Project"),
        )
        project = await create_and_refresh(db, Project(**body.project.model_dump()))
        project_id = project.id
    else:
        assert body.project_id is not None  # schema 已保证二选一
        await require_entity(
            db,
            Project,
            body.project_id,
            detail=entity_not_found("Project"),
            status_code=400,
        )
        project_id = body.project_id

    text = normalize_text(body.text)
    chapters, _strategy = split_novel(text, chunk_lines=body.chunk_lines, min_lines=body.min_lines)
    if not chapters:
        # 原文为空或全是空白。返回 0 章而不是报错，前端可以提示"没有可导入的内容"。
        await db.commit()
        return created_response(NovelImportRead(project_id=project_id, imported=0, chapter_ids=[]))

    chapter_ids = await import_chapters(db, project_id=project_id, chapters=chapters)
    await db.commit()
    return created_response(
        NovelImportRead(project_id=project_id, imported=len(chapter_ids), chapter_ids=chapter_ids)
    )