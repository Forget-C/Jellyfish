"""分镜补漏只发布本场候选，已确认依据仍取任务受理快照。"""
from hashlib import sha256

from app.core.contracts.directing.scene_objects import SceneObjectCandidate
from app.models.task import Task
from app.services.chapters.storyboard_context import SceneContext
from app.services.chapters.storyboard_identity import overview
from app.services.chapters.storyboard_objects import pending_candidates, scene_key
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
    local = [item for item in peers if item.scene_id == scene.id]
    stories = {item.story_id for item in local or peers if item.story_id}
    story = next(iter(stories)) if len(stories) == 1 else None
    looks = {item.appearance_id: draft.appearances.get(story, {}).get(item.appearance_id, {}).get('name')
             for item in peers if story and item.story_id == story}
    matches = [item for item in local if not look or looks.get(item.appearance_id) == look]
    if matches:
        return (matches[0].candidate.id if len(matches) == 1 else None), None, None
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
        decision = {'missed_id': missed['id'], 'member_id': member, 'name': name,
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
        additions[identity] = SceneObjectCandidate(id=identity, kind=kind, name=name, description='',
            excerpt=text[start:end], span={'start': start, 'end': end}, backfill_task_id=task.id)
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
