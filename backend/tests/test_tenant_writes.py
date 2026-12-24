"""受限会话的写入契约。提交或回滚后在独立会话核实结果。"""

from uuid import uuid4

import pytest

from app.models import Actor, ActorImage, Chapter, FileItem, FileUsage, ProjectActorLink
from app.schemas.generation_canvas import CanvasSave
from app.services.generation_canvas.errors import CanvasDomainError
from app.services.generation_canvas.store import CanvasStore
from tests.test_tenant_access import engine, project, shared


def media():
    key = uuid4().hex
    return FileItem(id=key, name="素材", storage_key=key, type="image")


async def test_file_is_assigned_once_and_cannot_be_copied_across_memberships(engine):
    async with shared(engine) as (a, b):
        file = media()
        key = file.id
        async with a.session() as db:
            db.add(file)
            await db.commit()
            assert file.tenant_id == "Tenant"
        async with b.session() as db:
            with pytest.raises(ValueError):
                db.add(file)
            with pytest.raises(ValueError):
                await db.merge(file, load=False)
            with pytest.raises(ValueError):
                await db.merge(file)
            copy = media()
            copy.tenant_id = file.tenant_id
            db.add(copy)
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
        async with a.session() as db:
            saved = await db.get(FileItem, key)
            saved.tenant_id = "tenant"
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
            assert (await db.get(FileItem, key)).tenant_id == "Tenant"


def chapter(parent):
    return Chapter(id=uuid4().hex, index=1, title="原章", project=parent)


@pytest.mark.parametrize("foreign_tenant", [True, False])
async def test_project_chapter_and_file_must_agree_in_one_transaction(engine, foreign_tenant):
    async with shared(engine) as (a, b):
        other = b if foreign_tenant else a
        first, second, file = project(), project(), media()
        original = chapter(first)
        async with other.session() as db:
            db.add_all([first, original])
            await db.commit()
        key = second.id
        async with a.session() as db:
            db.add(second)
            await db.flush()
            db.add_all([file, FileUsage(
                project_id=key, chapter_id=original.id, file=file, usage_kind="chapter",
            )])
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
        async with a.session() as db:
            assert await db.get(type(second), key) is None
        async with other.session() as db:
            assert (await db.get(Chapter, original.id)).project_id == first.id


async def test_valid_relationships_then_attempted_reparent_via_relationship(engine):
    async with shared(engine) as (a, b):
        first, second, file = project(), project(), media()
        original = chapter(first)
        async with a.session() as db:
            db.add_all([first, original])
            await db.flush()
            db.add_all([file, FileUsage(
                project_id=first.id, chapter_id=original.id, file=file, usage_kind="chapter",
            )])
            await db.commit()
        key = second.id
        async with a.session() as db:
            loaded = await db.get(Chapter, original.id)
            loaded.project = second
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
        async with b.session() as db:
            db.add(Chapter(id=uuid4().hex, index=2, title="错挂", project_id=first.id))
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
        async with a.session() as db:
            assert (await db.get(Chapter, original.id)).project_id == first.id
            assert await db.get(type(second), key) is None


@pytest.mark.parametrize("shared_tenant", [False, True])
async def test_canvas_save_checks_media_refs_but_keeps_exact_ids_as_text(engine, shared_tenant):
    async with shared(engine) as (a, b):
        foreign, own = media(), media()
        current = project() if shared_tenant else None
        project_id = current.id if current else None
        async with (a if shared_tenant else b).session() as db:
            db.add(foreign)
            if current:
                other = project()
                db.add_all([current, other])
                await db.flush()
                db.add(FileUsage(project_id=other.id, file_id=foreign.id, usage_kind="upload"))
            await db.commit()
        async with a.session() as db:
            db.add(own)
            if current:
                db.add(FileUsage(project_id=project_id, file=own, usage_kind="upload"))
            canvas = await CanvasStore(db, project_id).create("引用")
            await db.commit()
        key = canvas.id
        text = {"id": "t", "type": "content.text", "text": foreign.id}

        def save(file):
            image = {"id": "i", "type": "content.image", "file_id": file.id}
            return CanvasSave(request_id="save", expected_revision=0,
                              document={**canvas.document, "cards": [text, image]})

        async with a.session() as db:
            with pytest.raises(CanvasDomainError) as exc:
                await CanvasStore(db, project_id).save(key, save(foreign))
            assert exc.value.detail["code"] == "INVALID_MEDIA_FILE"
            await db.rollback()
        async with a.session() as db:
            store = CanvasStore(db, project_id)
            assert await store.save_receipt(key, "save") is None
            assert (await store.save(key, save(own)))["revision"] == 1
            await db.commit()
        async with a.session() as db:
            store = CanvasStore(db, project_id)
            assert (await store.save(key, save(own)))["revision"] == 1
            cards = (await store.read(key)).document.cards
            assert (cards[0].text, cards[1].file_id) == (foreign.id, own.id)


async def test_stale_entity_cannot_write_after_another_tenant_reuses_key(engine):
    async with shared(engine) as (a, b):
        async with a.session() as stale:
            first = project()
            key = first.id
            stale.add(first)
            await stale.commit()
            async with a.session() as deleting:
                await deleting.delete(await deleting.get(type(first), key))
                await deleting.commit()
            async with b.session() as replacement:
                second = project()
                second.id = key
                replacement.add(second)
                await replacement.commit()
            first.name = "覆盖"
            with pytest.raises(ValueError):
                await stale.commit()
            await stale.rollback()
        async with b.session() as db:
            assert (await db.get(type(first), key)).name == "项目"


async def test_project_asset_links_and_image_slots_check_the_second_endpoint(engine):
    async with shared(engine) as (a, b):
        first, second = project(), project()
        foreign = media()
        async with b.session() as db:
            db.add(foreign)
            await db.commit()
        async with a.session() as db:
            db.add_all([first, second])
            await db.flush()
            actor = Actor(id=uuid4().hex, project_id=first.id, name="演员")
            db.add(actor)
            await db.commit()
        async with a.session() as db:
            db.add(ProjectActorLink(project_id=second.id, actor_id=actor.id))
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
            db.add(ActorImage(actor_id=actor.id, file_id=foreign.id))
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
            db.add(ProjectActorLink(project_id=first.id, actor_id=actor.id))
            await db.commit()
