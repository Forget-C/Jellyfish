"""分镜补漏只发布本场候选，已确认依据仍取任务受理快照。"""
from hashlib import sha256
from time import time_ns

from fastapi import HTTPException

from app.core.contracts.directing.scene_storyboard import SceneStoryboard
from app.services.chapters import storyboard_context, storyboard_identity, storyboard_corrections
from app.services.directing.storyboard_assembly import storyboard_design_inputs, validate_storyboard
from app.services.studio.file_usages import upsert_file_usage
from app.services.task_service import TaskService

from app.core.contracts.directing.scene_objects import SceneObjectCandidate
from app.models.task import Task
from app.services.chapters.storyboard_context import SceneContext
from app.services.chapters.storyboard_identity import overview
from app.services.chapters.storyboard_objects import pending_candidates, production_group, scene_key
from app.services.chapters.storyboards import read_draft
from app.services.directing.storyboard_scope import source_span


def _match(draft, scene, items, missed):
    """本场同名先查正式成员和候选，跨场只建议身份，绝不移用图片或确认状态。"""
    name, kind = missed['name'], missed['kind']
    look = missed.get('appearance')
    peers = []
    for item in items:
        context = draft.contexts.get(item.scene_id)
        aliases = context.merged_aliases.get(item.candidate.id, []) if context else []
        names = [item.candidate.name, *aliases]
        if item.extracted_candidate:
            names.append(item.extracted_candidate.name)
        if item.candidate.kind == kind and name in names:
            peers.append(item)

    def appearance(item):
        return draft.appearances.get(item.story_id, {}).get(item.appearance_id, {}).get('name')

    local = [item for item in peers if item.scene_id == scene.id]
    for adopted in (True, False):
        matches = [item for item in local if item.adopted == adopted and (not look or appearance(item) == look)]
        if matches:
            return (matches[0].candidate.id if len(matches) == 1 else None), None, None

    # 同名制作对象可以独立存在，先用明确的形象消歧，避免另建一个制作对象。
    exact = [item for item in peers if look and appearance(item) == look]
    stories = {item.story_id for item in exact or local or peers if item.story_id}
    story = next(iter(stories)) if len(stories) == 1 else None
    looks = {item.appearance_id: appearance(item) for item in peers if story and item.story_id == story}
    return None, story, looks


async def backfill(db, row, task, result):
    """在草稿锁内核对同版成员，回填与分镜终态一起提交，重读不写入。"""
    draft = read_draft(row)
    scene = next(item for item in draft.scenes if item.id == task.input_snapshot['scene_id'])
    key = scene_key(draft, scene)
    text = draft.raw_text[scene.span.start:scene.span.end]
    context = dict(draft.contexts).get(scene.id, SceneContext())
    items = (await overview(db, task.project_id, draft)).items
    local = [item for item in items if item.scene_id == scene.id and not item.adopted]
    additions = {}
    assignments = {}
    stories = {}
    decisions = []
    for missed in result['review_draft']['missed_objects']:
        if missed.get('importance') == 'detail':
            continue
        name, kind = missed['name'], missed['kind']
        member, story, looks = _match(draft, scene, items, missed)
        decision = {'missed_id': missed['id'], 'source_task_id': task.id, 'excerpt': missed['excerpt'], 'member_id': member, 'name': name,
                    'appearance': missed.get('appearance'),
                    'shot_ids': [shot['id'] for shot in result['review_draft']['shots']
                                 if missed['id'] in shot.get('object_ids', [])],
                    'required': missed.get('importance') == 'required'}
        decisions.append(decision)
        if looks is None or name in context.rejected_objects.values():
            continue
        try:
            start, end = source_span(text, missed['excerpt'])
        except ValueError:
            continue
        if name not in text[start:end]:
            continue
        candidate = SceneObjectCandidate(id=missed['id'], kind=kind, name=name, description='',
            excerpt=text[start:end], span={'start': start, 'end': end}, backfill_task_id=task.id)
        if not story:
            _, story = production_group(draft, scene, candidate)
        appearance = missed.get('appearance') or ''
        story = story or stories.setdefault((kind, name), sha256(f'{key}:{kind}:{name}:{start}:{end}'.encode()).hexdigest())
        matched = [identity for identity, label in looks.items() if not appearance or label == appearance]
        look = matched[0] if len(matched) == 1 else 'default'
        if appearance and not matched:
            look = sha256(f'{story}:{appearance}'.encode()).hexdigest()[:32]
        identity = sha256(f'{key}:{story}:{look}'.encode()).hexdigest()
        if appearance or looks:
            assignments[identity] = {'story': story, 'appearance': look, 'name': looks.get(look) or appearance,
                                     'match_required': len(matched) > 1}
        decision['member_id'] = identity
        additions[identity] = candidate.model_copy(update={'id': identity})
    result['backfill_decisions'] = decisions
    if not additions:
        return
    # 本场只有一个有效候选批次。原始内容与暂存分别转接，避免把未保存的更名变成提取结果。
    candidates = []
    if local:
        source = await db.get(Task, local[0].task_id)
        candidates = pending_candidates(source, context)
        assignments.update({item.candidate.id: {'story': item.story_id, 'appearance': item.appearance_id,
            'name': dict(draft.appearances).get(item.story_id, {}).get(item.appearance_id, {}).get('name', ''),
            'match_required': bool(item.match_ids)} for item in local if item.story_id})
        if batch := dict(draft.candidate_edits).get(scene.id):
            batch.task_id = task.id
            row.candidate_edits = {**row.candidate_edits, scene.id: batch.model_dump(mode='json')}
    result.update(backfill_key=key, assignments=assignments,
                  objects=[item.model_dump(mode='json') for item in [*candidates, *additions.values()]])


async def decide(db, row, draft, scene, task, body):
    """在草稿锁内仅确认所见成员，保留当前草案及原任务输入。"""
    options = task.result.get('backfill_decisions', [])
    chosen = next((item for item in options if item['missed_id'] == body.missed_id), None)
    if (not chosen or not chosen['member_id'] or not body.backfill_choice
            or chosen.get('choice') and not (chosen['choice'] == 'confirm' and body.backfill_choice == 'repair')):
        raise HTTPException(409, '请刷新后核对补漏对象')
    key = chosen['member_id']
    review = await overview(db, task.project_id, draft)
    item = next((entry for entry in review.items if entry.scene_id == scene.id and entry.candidate.id == key), None)
    if not item or item.match_ids or item.read_only or (item.adopted and body.backfill_choice != 'repair'):
        raise HTTPException(409, '请在全场对象中核对补漏成员')
    if body.backfill_choice == 'reject':
        edit = storyboard_context.SceneContextEdit(revision=draft.revision, scene_id=scene.id, scope='object',
            object_action='discard', object_task=item.task_id, object_id=key, choices={key: None})
        await storyboard_context.prepare_context(db, task.project_id, row, draft, edit)
    elif not item.adopted:
        decision = storyboard_identity.CrossSceneDecision(task_id=item.task_id, story_id=item.story_id or key,
            asset_id=item.asset_id, image_file_id=item.image_file_id)
        storyboard_identity.adopt(row, draft, review, storyboard_identity.CrossSceneAdoption(
            revision=draft.revision, decisions={key: decision}), keep_draft=scene.id)
    else:
        row.revision += 1
        row.record_action()
    if body.backfill_choice == 'repair':
        await _repair(db, row, scene, task, chosen)
    task.result = {**task.result, 'backfill_decisions': [
        {**entry, 'choice': 'confirm' if body.backfill_choice == 'repair' else body.backfill_choice} if entry is chosen else entry for entry in options]}


async def _repair(db, row, scene, task, chosen):
    """只把本次选中的正式成员补到原执行依据，复用原拍法、镜头次序与制作计划。"""
    if not chosen['shot_ids'] or not task.result.get('review') or task.result.get('production_conflicts'):
        raise HTTPException(409, '请先核对补漏依赖和制作方案')
    snapshot = task.input_snapshot
    draft = read_draft(row)
    key, missed = chosen['member_id'], chosen['missed_id']
    context = draft.contexts[scene.id]
    current = await storyboard_context.execution_inputs(db, task.project_id, draft, scene, context)
    extra = next(obj for obj in current['objects'] if obj['id'] == key)
    args = dict(snapshot['run_args'])
    frozen = SceneContext.model_validate(snapshot['scene_context'])
    if not any(obj['id'] == key for obj in args['objects']):
        args['objects'] = [*args['objects'], extra]
        frozen.objects.append(next(obj for obj in context.objects if obj.id == key))
    prior = SceneStoryboard.model_validate(task.result['review_draft'])
    prior.missed_objects = [obj for obj in prior.missed_objects if obj.id != missed]
    for shot in prior.shots:
        if shot.id not in chosen['shot_ids']:
            continue
        for part in (shot, *shot.occurrences):
            if part.object_ids:
                part.object_ids = list(dict.fromkeys(key if value == missed else value for value in part.object_ids))
        for design in shot.designs:
            if design.object_id == missed:
                design.object_id = key
    for design in prior.designs:
        if design.object_id == missed:
            design.object_id = key
    try:
        validate_storyboard(prior, args)
    except ValueError as error:
        raise HTTPException(409, '引用调整涉及结构变化，请单独核对镜头方案') from error
    design = storyboard_design_inputs(args)
    files = sorted({obj['image_file_id'] for obj in args['objects'] if obj.get('image_file_id')})
    for file_id in files:
        await upsert_file_usage(db, file_id=file_id, project_id=task.project_id,
            chapter_id=snapshot['chapter_id'], usage_kind='canvas_storyboard_source',
            source_ref=f"{snapshot['canvas_id']}:{file_id}")
    revision = {name: snapshot[name] for name in (
        'canvas_id', 'scene_id', 'chapter_id', 'task_public_metadata', 'interactive_initial_revision',
        'storyboard_request', 'model_id', 'model_name', 'provider_key', 'model_execution_basis',
        'predecessor_title', 'chapter_descriptions', 'grouping_sources') if name in snapshot}
    revision.update(
        run_args=args, scene_context=frozen.model_dump(mode='json'), object_order=str(time_ns()),
        description_ids=[item['id'] for item in design['objects'] if 'description' in item],
        prepared_reference_ids=design.get('prepared_reference_ids'), chapter_revision_from=task.id,
        chapter_candidate=prior.model_dump(mode='json'), review_exact_plan=True,
        chapter_recheck={'report': task.result['review'], 'recheck_shot_ids': chosen['shot_ids']},
        chapter_fallback={'task_id': task.id, 'basis': {}, 'dependents': {}},
        chapter_backfill=[{**entry, 'choice': 'repair'} if entry is chosen else entry
                          for entry in task.result['backfill_decisions']])
    updated = await TaskService(db).submit(
        inputs=[('prepared-reference', index, file_id) for index, file_id in enumerate(files)],
        kind=task.kind, title=f'补漏续修 · {scene.title}', target_type=task.target_type,
        target_id=row.id, project_id=task.project_id, provider_id=task.provider_id, snapshot=revision)
    storyboard_corrections.carry(row, updated, revision)
    row.task_ids = {**row.task_ids, scene.id: updated.id}
