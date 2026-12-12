"""场次依据只适用于当前流程确认的原文版本和范围。"""
from typing import Literal

from fastapi import HTTPException
from pydantic import Field

from app.core.contracts.directing.common import Contract, Identity
from app.core.contracts.directing.shooting_preparation import ShootingNote, ShootingPreparation
from app.services.chapters.storyboard_objects import AdoptedObject, adopt_objects, last_extraction, validate_assets
from app.services.directing.workspace import WorkspaceService
from app.models.directing import ChapterShootingExplanation
from app.services.generation_canvas.model_options import get_canvas_model_option


class SceneContextEdit(Contract):
    """只接受人工选定的模型身份和拍摄要求。"""

    revision: int
    scene_id: Identity
    note: str = Field(default='', max_length=10000)
    model_id: Identity | None = None
    model_changed: bool = False
    object_task: str | None = None
    object_action: Literal['saved', 'skip', 'adopt'] = 'skip'
    choices: dict[str, str | None] = Field(default_factory=dict)
    story_ids: dict[str, Identity] = Field(default_factory=dict)


class SceneContext(Contract):
    """按场次保存用户已确认的选择。"""

    note: str = ''
    model_id: str | None = None
    model_name: str | None = None
    individual_model: bool = False
    objects: list[AdoptedObject] = Field(default_factory=list)
    reviewed_task: str | None = None


async def video_option(db, model_id):
    """提交时再次核对实际可用的模型。"""
    option = await get_canvas_model_option(db, model_id)
    if option.category != 'video' or not option.capability:
        raise HTTPException(409, '请选择可用的视频模型或仅生成分镜设计')
    return option


def invalidate_runs(row, scenes, affected):
    """按原文顺序传递依赖变化。仅移除草稿指针，历史任务仍可追溯。"""
    selected = {scene.id for scene in scenes if scene.selected}
    for scene in scenes:
        if scene.predecessor_id in selected and scene.predecessor_id in affected:
            affected.add(scene.id)
    if row.waiting_authorizations:
        row.waiting_authorizations = [scene.id for scene in scenes if scene.id in row.waiting_authorizations
                                      and scene.selected and scene.predecessor_id in selected and scene.id not in affected]
    row.task_ids = {key: task for key, task in (row.task_ids or {}).items() if key not in affected}


async def prepare_context(db, project_id, row, draft, edit: SceneContextEdit):
    """仅更新当前场次，使用已确认划分修订防止并发覆盖。"""
    scene = next((item for item in draft.scenes if item.id == edit.scene_id), None)
    if not scene or row.stage != 'configure' or row.revision != edit.revision:
        raise HTTPException(409, '请刷新后核对当前场次')
    option = await video_option(db, edit.model_id) if edit.model_id else None
    context = SceneContext(note=edit.note.strip(), model_id=edit.model_id, model_name=option.name if option else None)
    await adopt_objects(db, project_id, draft, edit, context)
    previous = draft.contexts.get(scene.id, SceneContext())
    context.individual_model = previous.individual_model or edit.model_changed or previous.model_id != context.model_id
    if (previous.note, previous.model_id, previous.objects) != (context.note, context.model_id, context.objects):
        invalidate_runs(row, draft.scenes, {scene.id})
    row.contexts = {**(row.contexts or {}), scene.id: context.model_dump(mode='json')}
    row.revision += 1
    await db.flush()


class BatchVideoModel(Contract):
    """仅在用户明确选择时覆盖本场单独设置的模型或纯设计选项。"""

    revision: int
    model_id: Identity | None
    overwrite: bool = False


async def apply_video_model(db, row, draft, edit: BatchVideoModel):
    """锁内按当前勾选范围一次应用，不改动对象和解释。"""
    if row.stage != 'configure' or row.revision != edit.revision:
        raise HTTPException(409, '请刷新后核对生成范围')
    option = await video_option(db, edit.model_id) if edit.model_id else None
    contexts = dict(row.contexts or {})
    changed = set()
    count = 0
    for scene in draft.scenes:
        context = draft.contexts.get(scene.id, SceneContext())
        if not scene.selected or (context.individual_model and not edit.overwrite):
            continue
        count += 1
        if context.model_id != edit.model_id:
            changed.add(scene.id)
        context.model_id = edit.model_id
        context.model_name = option.name if option else None
        context.individual_model = False
        contexts[scene.id] = context.model_dump(mode='json')
    if not count:
        raise HTTPException(422, '没有可应用的场次')
    invalidate_runs(row, draft.scenes, changed)
    row.contexts = contexts
    row.revision += 1
    await db.flush()


async def available_notes(db, chapter_id, version, scene):
    """仅提示同版、已采用且范围与本场相交的解释。"""
    record = await db.get(ChapterShootingExplanation, (chapter_id, version))
    if not record:
        return []
    return [note.text for note in ShootingPreparation.model_validate(record.preparation).notes
            if note.choice == 'adopt' and (not note.scope or (
                note.scope.start < scene.span.end and scene.span.start < note.scope.end))]


async def execution_inputs(db, project_id, draft, scene, context):
    """将实际执行依据固定在任务输入中。"""
    option = await video_option(db, context.model_id) if context.model_id else None
    extraction = await last_extraction(db, project_id, draft, scene)
    if extraction and extraction.id != context.reviewed_task:
        raise HTTPException(409, '请先核对本场对象，等待提取、沿用已保存参考或跳过')
    if context.objects:
        validate_assets(await WorkspaceService(db, project_id).assets(main_only=True), context.objects)
    objects = [item.model_dump(include={'id', 'kind', 'name', 'excerpt', 'asset_id', 'image_file_id'})
               for item in context.objects]
    notes = [ShootingNote(id=scene.id, text=context.note, scope=scene.span.model_dump()).model_dump(mode='json')
             ] if context.note else []
    return {'shooting_notes': notes, 'objects': objects, 'production_model_id': context.model_id,
            'pending_modality': 'video' if option else 'image', 'production_model_name': option.name if option else None,
            'production_capability': option.capability.model_dump(mode='json') if option else None}
