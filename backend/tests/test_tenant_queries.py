"""通过受限会话契约检查模型归属声明及租户明细读取。"""

from uuid import uuid4

import pytest
from sqlalchemy import delete, exists, func, literal_column, select, text
from sqlalchemy.exc import InvalidRequestError
from sqlalchemy.orm import aliased, selectinload

from app.core.contracts.file_service import FileListQuery
from app.core.db import Base
from app.core.tenant_models import PARENTS, ROOTS, parent_key
from app.models.studio import Chapter, FileItem, FileType, Project
from app.models.studio_projects import ChapterHistory
from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository
from tests.test_tenant_access import engine, project, shared


def test_all_business_models_reach_a_tenant_root():
    tables = Base.metadata.tables
    assert set(tables) == ROOTS | PARENTS.keys()
    assert ROOTS.isdisjoint(PARENTS)
    for table in tables.values():
        seen = set()
        while table.name in PARENTS:
            assert table.name not in seen
            seen.add(table.name)
            key = parent_key(table)
            assert all(not edge.parent.nullable for edge in key.elements)
            table = key.referred_table
        assert "tenant_id" in table.c


async def seed(access, index):
    async with access.session() as db:
        root = project()
        db.add(root)
        await db.flush()
        chapter = Chapter(id=uuid4().hex, project_id=root.id, index=index, title="隔离")
        db.add(chapter)
        await db.flush()
        history = ChapterHistory(chapter_id=chapter.id, content={"index": index})
        db.add(history)
        await db.commit()
        return root, chapter, history


async def test_detail_by_key_and_lock(engine):
    async with shared(engine) as (a, b):
        _, hidden, foreign = await seed(b, 1)
        _, visible, own = await seed(a, 2)
        async with a.session() as db:
            assert await db.get(Chapter, hidden.id) is None
            assert (await db.get(Chapter, visible.id)).id == visible.id
            assert await db.get(ChapterHistory, foreign.id, with_for_update=True) is None
            assert (await db.get(ChapterHistory, own.id, with_for_update=True)).content == {"index": 2}


async def test_refresh_after_key_reuse(engine):
    async with shared(engine) as (a, b):
        _, visible, _ = await seed(a, 2)
        async with a.session() as db:
            current = await db.get(Chapter, visible.id)
            await db.refresh(current)
            assert current.title == "隔离"
            await db.commit()
            async with a.session() as writer:
                await writer.delete(await writer.get(Chapter, visible.id))
                await writer.commit()
            async with b.session() as writer:
                root = project()
                writer.add(root)
                await writer.flush()
                writer.add(Chapter(id=visible.id, project_id=root.id, index=2, title="不可见"))
                await writer.commit()
            with pytest.raises(InvalidRequestError):
                await db.refresh(current)


async def test_alias_search_outer_join_and_page(engine):
    async with shared(engine) as (a, b):
        _, hidden, _ = await seed(b, 1)
        first, visible, _ = await seed(a, 2)
        _, last, _ = await seed(a, 3)
        async with a.session() as db:
            alias = aliased(Chapter)
            ids = (hidden.id, visible.id, last.id)
            query = select(alias.id).where(alias.id.in_(ids), alias.title.contains("隔")).order_by(alias.index)
            assert list(await db.scalars(query.limit(1))) == [visible.id]
            assert list(await db.scalars(query.offset(1))) == [last.id]
            assert await db.scalar(select(func.count()).select_from(query.subquery())) == 2
            joined = select(Project.id, alias.id).outerjoin(alias, alias.id == hidden.id).where(Project.id == first.id)
            assert (await db.execute(joined)).all() == [(first.id, None)]
            hydrated = await db.scalar(select(Project).where(Project.id == first.id).options(selectinload(Project.chapters)))
            assert [row.id for row in hydrated.chapters] == [visible.id]
            for key, present in ((hidden.id, False), (visible.id, True)):
                exists_query = select(Chapter.id).where(Chapter.id == key).exists()
                assert await db.scalar(select(exists_query)) is present
            count_query = select(func.count()).select_from(Chapter).where(Chapter.id.in_(ids))
            assert await db.scalar(count_query) == 2
            assert await db.scalar(select(func.count(Chapter.id)).where(Chapter.id.in_(ids))) == 2


async def test_unscoped_reads_require_dedicated_access(engine):
    async with shared(engine) as (a, _):
        async with a.session() as db:
            for query in (
                select(Chapter.__table__),
                select(exists().where(Chapter.id == "test")),
                text("select * from chapters"),
                select(Chapter).from_statement(text("select * from chapters")),
                select(Project.id, Chapter.__table__.c.title),
                select(Project.id, literal_column("(select count(*) from chapters)")),
            ):
                with pytest.raises(ValueError):
                    await db.execute(query)


async def test_orm_fetch_for_synchronization(engine):
    async with shared(engine) as (a, _):
        async with a.session() as db:
            result = await db.execute(delete(Chapter).where(Chapter.id == "missing").execution_options(synchronize_session="fetch"))
            assert result.rowcount == 0


async def test_file_catalog_counts_and_key_checks(engine):
    async with shared(engine) as (a, b):
        token = uuid4().hex
        for index, access in enumerate((b, a, a)):
            async with access.session() as db:
                db.add(FileItem(
                    id=uuid4().hex, name=f"{index}-{token}", type=FileType.image,
                    tenant_id=access.principal.membership.tenant_id, owner_user_id="same",
                    storage_key=f"files/{token}-{index}.png",
                ))
                await db.commit()
        async with a.session() as db:
            catalog = SqlAlchemyFileMetadataRepository(db)
            items, total = await catalog.list_files(FileListQuery(q=token, order="name", page_size=1, is_desc=False))
            assert total == 2
            assert [item.name for item in items] == [f"1-{token}"]
            assert not await catalog.has_registered_key(f"files/{token}-0.png")
            assert await catalog.has_registered_key(f"files/{token}-1.png")
