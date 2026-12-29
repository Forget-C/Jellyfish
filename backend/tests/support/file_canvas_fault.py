"""仅在 file_media_access 隔离环境中临时改变本次合成画布的固定来源或文档版本。"""
import asyncio
import os
import re
import sys

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models.generation_canvas import GenerationCanvas
from tests.support.file_media_access import browser_app


async def main(project, canvas_id, chapter, fault):
    browser_app()  # 必须为回环测试库、桶和临时授权装配
    if not re.fullmatch(r"s12b-[a-f0-9]{16}", project) or chapter != project + "-chapter":
        raise ValueError("需要本次临时章节")
    engine = create_async_engine(os.environ["DATABASE_URL"])
    try:
        async with AsyncSession(engine) as db, db.begin():
            canvas = (await db.scalars(select(GenerationCanvas).where(
                GenerationCanvas.tenant_id == "default", GenerationCanvas.id == canvas_id,
                GenerationCanvas.project_id == project, GenerationCanvas.kind == "scene",
            ).with_for_update())).one()
            source = canvas.document["fixed_source"]
            if source["chapter_id"] not in (chapter, chapter + "-missing"):
                raise ValueError("固定来源不匹配")
            canvas.document = {
                **canvas.document,
                "fixed_source": {**source, "chapter_id": chapter + "-missing" if fault == "missing" else chapter},
                "schema_version": 99 if fault == "unreadable" else 2,
            }
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main(*sys.argv[1:]))
