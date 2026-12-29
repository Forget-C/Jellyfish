"""通过固定记录契约和文件详情验证制作依赖。"""

import pytest

from app.services.studio.file_locations import file_usage_detail
from app.services.studio.files import build_file_service
from tests.directing.test_store import output, scoped_database, setup_story


@pytest.mark.asyncio
@pytest.mark.parametrize("body", [{"items": None}, {"items": []}])
async def test_unreadable_cut_is_unverified_until_recovered(tmp_path, body):
    """索引仍指向 Take 时，损坏的剪辑正文不能当作一处已核清使用。"""
    async with scoped_database(tmp_path) as sessions, sessions.begin() as db:
        store, scene, _, _, prompts = await setup_story(db)
        await output(db, prompts[0])
        take = await store.register_take(prompt_revision_id=prompts[0], task_id="task1", output_ordinal=0)
        cut = await store.save_revision(scene, kind="cut", payload={"items": [
            {"kind": "media", "id": "clip", "take_id": take.id, "timeline_start_ms": 0,
             "media_range": {"source_in_ms": 2000, "source_out_ms": 5000}},
        ]})
        original = cut.payload

        async def detail():
            await db.flush()
            return await file_usage_detail(db, *await build_file_service(db).get_file(take.file_id))

        cut.payload = body
        unreadable = await detail()
        assert unreadable.unverified_directing_usages
        assert [item.record_id for item in unreadable.fixed_locations] == [take.id]
        assert unreadable.usage_count is None and not unreadable.can_request_deletion
        cut.payload = original
        restored = await detail()
        assert not restored.unverified_directing_usages
        assert {item.record_id for item in restored.fixed_locations} == {take.id, cut.id}


@pytest.mark.asyncio
async def test_unreadable_plan_cannot_verify_prompt_reference(tmp_path):
    """计划暂不可读时不能按提示词的单元编号猜测使用。"""
    async with scoped_database(tmp_path) as sessions, sessions.begin() as db:
        store, _, _, plan_id, prompts = await setup_story(db)
        plan = await store.revision(plan_id)
        original = plan.payload
        plan.payload = {"units": 1}
        await db.flush()
        files = build_file_service(db)
        view = await file_usage_detail(db, *await files.get_file("image1"))
        assert len(view.unverified_directing_usages) == 2
        assert view.usage_status == "unknown" and not view.can_request_deletion
        plan.payload = original
        await db.flush()
        recovered = await file_usage_detail(db, *await files.get_file("image1"))
        assert {item.record_id for item in recovered.fixed_locations} == {plan_id, prompts[0]}
        assert recovered.usage_status == "in_use"
