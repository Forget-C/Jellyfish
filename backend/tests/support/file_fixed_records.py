"""在 file_media_access 空库中经退役工作台的现存业务契约建立真实制作依赖。"""

import asyncio
import json
import os
import re
import sys
from copy import deepcopy

from sqlalchemy.ext.asyncio import create_async_engine

from app.core.contracts.directing.common import ROLES
from app.core.contracts.file_service import FileConflict
from app.services.directing.production import ProductionService
from app.services.studio.file_locations import file_usage_detail, request_file_deletion
from app.services.studio.files import build_file_service
from tests.directing.samples import SOURCE, design_sample, plan_sample
from tests.directing.test_store import frozen
from tests.support.file_media_access import browser_app
from tests.support.tenant import business_sessions


async def shoot(service, project, image):
    """固定设计、计划、提示与审稿，提交给隔离 Worker，只由实际交付登记 Take。"""
    scene = await service.create_sequence(chapter_id=project + "-ch", title="店内", position=0)
    design = await frozen(service, scene.id, "design", design_sample())
    plan = plan_sample(design.id)
    unit = plan["units"][0]
    unit["model_id"] = project
    unit["coverage"] = unit["coverage"][:1]
    unit["references"] = [{"id": "r1", "file_id": image, "purpose": "composition", "media_kind": "image",
                           "participant_ids": [], "ordinal": 0, "input_role": "first_frame", "source": SOURCE}]
    version = await frozen(service, scene.id, "plan", plan)
    prompt = await service.compile_unit(scene.id, version.id, "u1")
    review = await frozen(service, scene.id, "review", {
        "mode": "formal", "roles": list(ROLES), "context": {},
        "occurrences": [{"id": "o1", "prompt_revision_id": prompt.id, "plan_revision_id": version.id,
                         "unit_id": "u1", "coverage_item_id": "c1", "shot_id": "s1", "local_number": 1}],
        "rows": [{"role": role, "occurrence_id": "o1", "verdict": "pass",
                  "rationale": "合成样本核对", "findings": []} for role in ROLES],
    })
    task = await service.shoot(scene.id, prompt_id=prompt.id, review_id=review.id, request_id=project)
    return {"scene": scene.id, "plan": version.id, "prompt": prompt.id, "task": task.id}


async def check_failure(service, revision_id, scene, video):
    """仅在回滚的保存点内模拟本次合成草稿正文不可读，不改已确认版本或持久数据。"""
    db = service.db
    draft = await service.revision(revision_id, sequence_id=scene, kind="cut")
    if draft.confirmed_at:
        raise ValueError("只能对本次合成草稿注入故障")
    checkpoint = await db.begin_nested()
    try:
        draft.payload = {"items": None}
        await db.flush()
        view = await file_usage_detail(db, *await build_file_service(db).get_file(video))
        assert view.unverified_directing_usages and view.usage_count is None
        assert [row.kind for row in view.fixed_locations] == ["take"]
        try:
            await request_file_deletion(db, video, service.project_id)
        except FileConflict:
            pass
        else:
            raise AssertionError("损坏剪辑不能放开原件")
    finally:
        await checkpoint.rollback()


async def apply(service, project, mode, data):
    if mode == "shoot":
        return await shoot(service, project, data["image"])
    scene = data["scene"]
    if mode == "derive":
        plan = deepcopy((await service.revision(data["plan"], sequence_id=scene)).payload)
        plan["units"][0]["references"][0]["file_id"] = data["next"]
        changed = await service.save_revision(scene, kind="plan", payload=plan, parent_id=data["plan"])
        clip = {"kind": "media", "id": "clip", "take_id": data["take"], "timeline_start_ms": 0,
                "media_range": {"source_in_ms": 2000, "source_out_ms": 5000}}
        cut = await service.save_revision(scene, kind="cut", payload={"items": [clip]})
        cut_id = cut.id
        await check_failure(service, cut_id, scene, data["video"])
        return {"cut": cut_id, "changed": changed.id}
    if mode == "confirm":
        clip = {"kind": "media", "id": "selected", "take_id": data["take"], "timeline_start_ms": 0,
                "media_range": {"source_in_ms": 1000, "source_out_ms": 3000}}
        fixed = await frozen(service, scene, "cut", {"items": [clip]})
        changed = await service.save_revision(scene, kind="cut", payload={"items": []}, parent_id=fixed.id)
        await service.confirm_revision(changed.id, expected_version=1, actor_id="author")
        assert (await service.active_cut(scene)).id == changed.id
        return {"fixed": fixed.id, "current": changed.id}
    if mode == "release":
        await service.save_revision(scene, kind="cut", payload={"items": []},
                                    revision_id=data["cut"], expected_version=1)
        plan = deepcopy((await service.revision(data["changed"], sequence_id=scene)).payload)
        plan["units"][0]["references"] = []
        await service.save_revision(scene, kind="plan", payload=plan, revision_id=data["changed"], expected_version=1)
        return {}
    raise ValueError("未知操作")


async def main(project, mode, arguments):
    browser_app()
    if not re.fullmatch(r"s12b-[a-f0-9]{16}", project):
        raise ValueError("需要本轮合成项目")
    engine = create_async_engine(os.environ["DATABASE_URL"])
    try:
        sessions = await business_sessions(engine)
        async with sessions.begin() as db:
            result = await apply(ProductionService(db, project), project, mode, json.loads(arguments))
        print(json.dumps(result))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main(*sys.argv[1:]))
