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


async def test_legacy_actor_image_blocks_deletion_without_disclosing_foreign_rows(engine):
    """模拟旧库引用。异租户演员照不出现在所属租户，锁内删除仍须拒绝。"""
    from sqlalchemy import select
    from app.core.contracts.file_service import FileConflict
    from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository

    async with shared(engine) as (a, b):
        original, other = media(), media()
        async with a.session() as db:
            db.add(original)
            await db.commit()
        async with b.session() as db:
            actor = Actor(id=uuid4().hex, name=uuid4().hex)
            db.add_all([actor, other])
            await db.commit()
        # 只通过隔离测试引擎构造无法再经正式写入建立的关系。
        async with engine.begin() as conn:
            await conn.execute(ActorImage.__table__.insert().values(actor_id=actor.id, file_id=original.id))
        async with a.session() as db:
            assert await db.scalar(select(ActorImage.id).where(ActorImage.file_id == original.id)) is None
            with pytest.raises(ValueError, match="文件标识必须是字符串"):
                await db.blocked_portrait_files({FileItem.id})
            assert await db.blocked_portrait_files({original.id, other.id}) == {original.id}
            metadata = SqlAlchemyFileMetadataRepository(db)
            record = await metadata.get(original.id, for_update=True)
            with pytest.raises(FileConflict, match="原件来源或依赖未核清"):
                await metadata.require_unreferenced(record)
        async with b.session() as db:
            assert not await db.blocked_portrait_files({original.id, other.id})


async def test_foreign_plan_photos_block_only_current_file_fields(engine):
    from app.models.studio_projects import ShootingPlan

    async with shared(engine) as (a, b):
        actor, look, design, history = [media() for _ in range(4)]
        async with a.session() as db:
            db.add_all([actor, look, design, history])
            await db.commit()
        async with b.session() as db:
            owner = project()
            db.add(owner)
            await db.flush()
            chapter = Chapter(id=uuid4().hex, project_id=owner.id, index=1, title="隔离章")
            db.add(chapter)
            await db.flush()
            db.add(ShootingPlan(
                chapter_id=chapter.id, id=uuid4().hex, name="旧稿", initial_name="旧稿", revision=1,
                basis_version="1", structured_script={}, object_designs=[{"reference_file_id": design.id}],
                design_data={"_actor_photos": [{"file_id": actor.id}], "_look_photos": [{"file_id": look.id}],
                             "history": [{"file_id": history.id}]},
            ))
            await db.commit()
        async with a.session() as db:
            assert await db.blocked_portrait_files({actor.id, look.id, design.id, history.id}) == {
                actor.id, look.id, design.id,
            }


async def test_foreign_borrower_keeps_file_protected(engine):
    from app.models.character_looks import BorrowedLookImage, CharacterLook, CharacterLookImage
    from app.models.studio import Character

    async with shared(engine) as (a, b):
        source, borrower = project(), project()
        original = media()
        async with a.session() as db:
            db.add_all([source, original])
            await db.flush()
            role = Character(id=uuid4().hex, name="来源", project_id=source.id)
            db.add(role)
            await db.flush()
            look = CharacterLook(id=uuid4().hex, character_id=role.id, name="工装", request_id=uuid4().hex,
                                 fingerprint=uuid4().hex)
            db.add(look)
            await db.flush()
            member = CharacterLookImage(id=uuid4().hex, look_id=look.id, file_id=original.id, source="upload",
                                        view_angle="FRONT", is_primary=True, is_view_default=True)
            db.add(member)
            await db.commit()
            assert not await db.blocked_portrait_files({original.id})
        async with b.session() as db:
            db.add(borrower)
            await db.flush()
            target = Character(id=uuid4().hex, name="借方", project_id=borrower.id)
            db.add(target)
            await db.commit()
        async with engine.begin() as conn:
            await conn.execute(BorrowedLookImage.__table__.insert().values(
                character_id=target.id, image_id=member.id, file_id=original.id, purpose="旧借图",
            ))
        async with a.session() as db:
            assert await db.blocked_portrait_files({original.id}) == {original.id}
