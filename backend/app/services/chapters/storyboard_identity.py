"""对比各场已确认身份与待采用候选。故事身份与本场图片分别处理。"""
from collections import Counter, defaultdict
from typing import Literal

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select

from app.core.contracts.directing.common import Contract, Identity
from app.core.contracts.directing.scene_objects import SceneObjectCandidate
from app.core.contracts.directing.workspace import AssetSummary
from app.models.task import Task
from app.services.chapters import storyboard_candidates
from app.services.chapters.storyboard_context import SceneContext, invalidate_runs
from app.services.chapters.storyboard_objects import (
    AdoptedObject, load_object_statuses, pending_candidates, record_adoption,
)
from app.services.directing.workspace import WorkspaceService


class CrossSceneDecision(Contract):
    """正式采用时再次核对用户所见的候选与参考图。"""
    task_id: Identity | None
    story_id: Identity
    asset_id: Identity | None = None
    image_file_id: Identity | None = None


class CrossSceneAdoption(Contract):
    revision: int
    safe_only: bool = False
    decisions: dict[Identity, CrossSceneDecision] = Field(min_length=1)


class CrossSceneItem(Contract):
    scene_id: str
    task_id: str | None
    candidate: SceneObjectCandidate | AdoptedObject
    adopted: bool
    selected: bool | None = None
    read_only: bool = False
    story_id: str | None = None
    asset_id: str | None = None
    image_file_id: str | None = None
    reason_code: Literal['image_changed', 'updated', 'shared_image', 'identity_unconfirmed'] | None = None
    reason: str | None = None


class CrossSceneOverview(Contract):
    revision: int
    items: list[CrossSceneItem]
    assets: list[AssetSummary]


async def overview(db, project_id, draft):
    """对象管理覆盖全部场次，勾选范围只约束批量提取和生成。"""
    if draft.stage != 'configure':
        raise HTTPException(409, '请先确认场次划分')
    sources = await load_object_statuses(db, project_id, draft)
    tasks = {task.id: task for task in await db.scalars(select(Task).where(Task.id.in_(sources.values())))}
    assets = await WorkspaceService(db, project_id).assets(main_only=True)
    images = {(asset.kind, asset.id): asset.main_image_file_id for asset in assets}
    confirmed = defaultdict(set)
    items = []
    for scene in draft.scenes:
        context = draft.contexts.get(scene.id, SceneContext())
        saved = {item.id: item for item in context.objects}
        for item in saved.values():
            confirmed[item.kind, item.name].add(item.story_id or item.id)
        task_id, status = draft.object_task_ids.get(scene.id), draft.object_task_statuses.get(scene.id)
        task = tasks.get(sources.get(scene.id))
        candidates = {item.id: item for item in pending_candidates(task, context)}
        for candidate in (saved | candidates).values():
            old = saved.get(candidate.id)
            adopted = candidate.id not in candidates
            asset_id = old.asset_id if old else candidate.suggested_asset_id
            # 采用前比对提取时的主图，避免把后续更新的图片当作用户已核对的参考。
            image = images.get((candidate.kind, asset_id))
            if not old and asset_id:
                image = task.input_snapshot.get('suggested_images', {}).get(asset_id)
            items.append(CrossSceneItem(scene_id=scene.id, task_id=task.id if task else task_id or context.reviewed_task,
                read_only=not adopted and status in ('queued', 'running'),
                candidate=old if old and old.manual_scene_id else SceneObjectCandidate.model_validate(
                    candidate.model_dump(exclude={'story_id', 'image_file_id'})),
                adopted=adopted, story_id=(old.story_id or old.id) if old else None,
                asset_id=asset_id, image_file_id=old.image_file_id if old else image))
    names = Counter((item.candidate.kind, item.candidate.name) for item in items)
    local_names = Counter((item.scene_id, item.candidate.kind, item.candidate.name) for item in items)
    files = Counter(item.image_file_id for item in items if item.image_file_id)
    for item in items:
        obj = item.candidate
        key = obj.kind, obj.name
        if item.asset_id and (not item.image_file_id or item.image_file_id != images.get((obj.kind, item.asset_id))):
            item.reason_code = 'image_changed'
        if item.adopted or item.reason_code:
            continue
        if item.story_id:
            item.reason_code = 'updated'
            continue
        hint = obj.suggested_story_id
        if files[item.image_file_id] > 1:
            item.reason_code = 'shared_image'
        elif hint and local_names[item.scene_id, *key] == 1 and confirmed[key] == {hint} and obj.name in obj.excerpt:
            item.story_id = hint
        elif names[key] > 1 or confirmed[key] or hint:
            item.reason_code = 'identity_unconfirmed'
        else:
            item.story_id = obj.id
    # 与暂存时一致，尚未采用的其他场次候选也可以作为身份来源。
    identities = storyboard_candidates.story_ids(items)
    for item in items:
        batch = draft.candidate_edits.get(item.scene_id)
        change = batch.items.get(item.candidate.id) if batch and not item.adopted else None
        if not change:
            continue
        item.selected = change.selected
        # 已采用对象的更新需保留原提取文本，暂存输入由草稿单独提供。
        if not any(obj.id == item.candidate.id for obj in draft.contexts.get(item.scene_id, SceneContext()).objects):
            storyboard_candidates.apply_text(item.candidate, change)
        if change.story_id:
            if change.story_id == item.candidate.id or (item.candidate.kind, change.story_id) in identities:
                item.story_id = change.story_id
                if item.reason_code not in ('updated', 'image_changed'):
                    item.reason_code = None
            else:
                item.story_id = None
                item.reason_code = 'identity_unconfirmed'
        if change.reference_changed:
            item.asset_id, item.image_file_id = change.asset_id, change.image_file_id
            if change.asset_id and images.get((item.candidate.kind, change.asset_id)) != change.image_file_id:
                item.reason_code = 'image_changed'
            elif item.reason_code == 'image_changed':
                item.reason_code = None if item.story_id else 'identity_unconfirmed'
    labels = {'image_changed': '参考图已变化', 'updated': '有更新',
              'shared_image': '共用参考图待核对', 'identity_unconfirmed': '同名或身份待核对'}
    for item in items:
        item.reason = labels.get(item.reason_code)
    return CrossSceneOverview(revision=draft.revision, items=items, assets=assets)


def adopt(row, draft, review: CrossSceneOverview, body: CrossSceneAdoption):
    """按故事身份校验各场选择；保留未选对象与各场原文、描述和专用参考。"""
    decisions = body.decisions
    items = {item.candidate.id: item for item in review.items}
    if row.revision != body.revision or not decisions.keys() <= items.keys():
        raise HTTPException(409, '对象已变化，请重新核对')
    assets = {(asset.kind, asset.id): asset.main_image_file_id for asset in review.assets}
    identities = {(item.candidate.kind, item.story_id) for item in review.items if item.adopted}
    identities.update((items[key].candidate.kind, key) for key, choice in decisions.items() if choice.story_id == key)
    contexts = dict(row.contexts or {})
    affected = set()
    for scene in draft.scenes:
        entries = [item for item in review.items if item.scene_id == scene.id]
        target = [item for item in entries if item.candidate.id in decisions]
        if not target:
            continue
        context = draft.contexts.get(scene.id, SceneContext()).model_copy(deep=True)
        objects = {item.id: item for item in context.objects}
        for entry in target:
            obj = entry.candidate
            choice = decisions[obj.id]
            if entry.read_only or choice.task_id != entry.task_id or (obj.kind, choice.story_id) not in identities:
                raise HTTPException(409, '请重新核对候选与故事身份')
            if not entry.adopted and obj.id in objects:
                raise HTTPException(409, '请在待采用对象详情中核对新旧描述')
            if body.safe_only and (entry.adopted or entry.reason_code or choice.story_id != entry.story_id
                                   or choice.asset_id != entry.asset_id):
                raise HTTPException(409, '请逐项核对存在冲突的对象')
            if choice.asset_id and (not choice.image_file_id or assets.get((obj.kind, choice.asset_id)) != choice.image_file_id):
                raise HTTPException(409, '请更新失效的项目参考')
            value = AdoptedObject(**obj.model_dump(exclude={'asset_id', 'image_file_id', 'story_id'}), asset_id=choice.asset_id,
                story_id=choice.story_id if choice.story_id != obj.id else None,
                image_file_id=choice.image_file_id if choice.asset_id else None)
            objects[obj.id] = value
        context.objects = list(objects.values())
        context.skipped_objects = False
        if len({(obj.kind, obj.story_id or obj.id) for obj in context.objects}) != len(context.objects):
            raise HTTPException(409, '同一场次不能重复采用同一故事身份')
        if any(not item.adopted for item in target):
            record_adoption(context, target[0].task_id, [item.candidate for item in entries if not item.adopted], decisions)
        if contexts.get(scene.id, {}).get('objects') != context.model_dump(mode='json')['objects']:
            affected.add(scene.id)
        contexts[scene.id] = context.model_dump(mode='json')
    invalidate_runs(row, draft.scenes, affected)
    row.contexts = contexts
    row.revision += 1
    row.record_action()
