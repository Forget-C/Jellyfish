"""在草稿锁内核对同场重复，人工决定保持成员原有确认状态。 """
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field

from app.core.contracts.directing.common import Contract, Identity
from app.services.chapters import storyboard_candidates, storyboard_undo
from app.services.chapters.storyboard_appearances import validate_appearances
from app.services.chapters.storyboard_context import SceneContext, invalidate_runs
from app.services.chapters.storyboard_identity import overview
from app.services.chapters.storyboard_objects import record_adoption
from app.services.chapters.storyboard_organization import latest_report
from app.services.chapters.storyboards import read_draft


class DuplicateChoice(Contract):
    report_id: Identity
    revision: int
    member: Identity
    primary: Identity
    action: Literal['combine', 'independent', 'appearance']
    description: str = Field(max_length=2000)
    reference: Identity | None = None
    appearance: str = Field(default='', max_length=64)
    expected_impact: dict[str, str | None]


async def resolve(db, project_id, row, body):
    """从最新报告定位同一对成员，不能通过请求替换参考文件或改变整合范围。 """
    before = storyboard_undo.capture(row)
    draft = read_draft(row)
    review = await overview(db, project_id, draft)
    report = await latest_report(db, row, review.items)
    if row.revision != body.revision or not report or report.id != body.report_id:
        raise HTTPException(409, '请重新核对重复对象')
    entry = next((item for item in report.entries if item.id == body.member), None)
    if not entry or not (entry.duplicate_of or entry.detail_of) or entry.stale:
        raise HTTPException(409, '请重新核对重复对象')
    keys = {entry.id, entry.duplicate_of or entry.detail_of}
    pair = {item.candidate.id: item for item in review.items if item.candidate.id in keys and not item.read_only}
    if set(pair) != keys or body.primary not in keys or any(item.scene_id != entry.scene for item in pair.values()):
        raise HTTPException(409, '请重新核对重复对象')
    keep = pair[body.primary]
    extra = pair[next(iter(keys - {body.primary}))]
    if entry.detail_of:
        if body.primary != entry.detail_of or body.action == 'appearance':
            raise HTTPException(409, '请重新核对所属描述')
        expected = body.primary if keep.image_file_id else None
        if body.action == 'combine' and (not body.description.strip() or body.reference != expected):
            raise HTTPException(409, '请重新核对所属描述')
    context = draft.contexts.get(entry.scene, SceneContext())
    if sorted(keys) in context.independent_pairs:
        raise HTTPException(409, '请重新核对重复对象')
    if any(item.reason_code == 'updated' for item in pair.values()):
        raise HTTPException(409, '请重新核对重复对象')
    if body.action == 'independent':
        context.independent_pairs.append(sorted(keys))
    else:
        if extra.adopted and not keep.adopted:
            raise HTTPException(409, '请保留已确认对象')
        if keep.adopted and (body.action == 'combine' or extra.adopted):
            invalidate_runs(row, draft.scenes, {entry.scene}, body.expected_impact)
        if body.action == 'appearance':
            _separate(row, draft, context, keep, extra, body.appearance.strip())
        else:
            _combine(row, context, review, keep, extra, pair.get(body.reference), body, entry.detail_of)
        validate_appearances(context.objects)
    context.manual_memberships = sorted(set(context.manual_memberships) | keys)
    row.contexts = {**(row.contexts or {}), entry.scene: context.model_dump(mode='json')}
    if body.action != 'independent':
        pair_info = dict(scene=entry.scene, name=f'{keep.candidate.name} / {extra.candidate.name}',
                         story=keep.story_id or body.primary, merged=True)
        storyboard_undo.remember(row, before, uuid4().hex, {body.primary: pair_info},
                                 mode='duplicate', sources={entry.scene: keep.task_id})
    row.record_action()
    row.revision += 1
    await db.flush()


def _stage(row, item, **fields):
    batches = dict(row.candidate_edits or {})
    batch = batches.get(item.scene_id, {})
    edits = dict(batch.get('items', {})) if batch.get('task_id') == item.task_id else {}
    key = item.candidate.id
    edits[key] = {**edits.get(key, {}), **fields}
    row.candidate_edits = {**batches, item.scene_id: {'task_id': item.task_id, 'items': edits}}


def _separate(row, draft, context, keep, extra, label):
    story = keep.story_id or keep.candidate.id
    profiles = draft.appearances.setdefault(story, {})
    if not label or any(profile.get('name') == label for profile in profiles.values()):
        raise HTTPException(422, '请填写新形象名称')
    look = uuid4().hex
    profiles[look] = {'name': label}
    row.appearances = draft.appearances
    if extra.adopted:
        saved = next(item for item in context.objects if item.id == extra.candidate.id)
        saved.story_id = story
        saved.appearance_id = look
    else:
        _stage(row, extra, story_id=story, appearance_id=look)


def _combine(row, context, review, keep, extra, reference, body, detail):
    if body.reference and (not reference or not reference.image_file_id or reference.reason_code == 'image_changed'):
        raise HTTPException(409, '请更新失效的项目参考')
    primary, removed = keep.candidate.id, extra.candidate.id
    asset = reference.asset_id if reference else None
    image = reference.image_file_id if reference else None
    if reference is not keep:
        storyboard_candidates.check_new_reference(keep.candidate.kind, asset)
    if keep.adopted:
        saved = next(item for item in context.objects if item.id == primary)
        saved.description = body.description.strip()
        saved.asset_id, saved.image_file_id = asset, image
    else:
        _stage(row, keep, description=body.description.strip(), reference_changed=True, asset_id=asset, image_file_id=image)
    if extra.adopted:
        context.objects = [item for item in context.objects if item.id != removed]
    else:
        candidates = [item.candidate for item in review.items if not item.adopted and item.scene_id == extra.scene_id]
        record_adoption(context, extra.task_id, candidates, {removed})
    if detail:
        context.rejected_objects[removed] = extra.candidate.name
        context.merged_aliases.pop(removed, None)
    context.merge_evidence(primary, keep.candidate.name, removed, None if detail else extra.candidate.name, extra.candidate.excerpt)
