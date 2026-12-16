"""按需比较当前正式章节与单个未交付方案，锁内复核后只更新本方案。"""
from hashlib import sha256
from json import dumps
from typing import Literal

from sqlalchemy import select
from fastapi import HTTPException

from app.core.contracts.directing.common import Contract, Identity
from app.core.contracts.directing.workspace import SourceSpan
from app.models.task import Task
from app.models.studio import Chapter
from app.services.chapters import revision, storyboard_generation, storyboards
from app.services.chapters.storyboard_context import PlanDecision, include_dependents, invalidate_runs


class SyncPreview(Contract):
    """位置按原文字符计数，无法可靠定位时留空供人工核对。"""

    version: str
    same_text: bool
    revision: int
    positions: dict[str, SourceSpan | None]
    references: dict[str, list[SourceSpan | None]]
    conflicts: dict[str, list[str]]
    direct: list[str]
    dependent: list[str]
    results: list[str]
    waiting: list[str]


def position(span, before, after):
    """复用章节改稿的唯一摘录和上下文消歧规则。"""
    if before == after:
        return span
    anchor = dict(start=span.start, end=span.end, excerpt=before[span.start:span.end])
    moved = revision.relocate({'features': [anchor]}, before, after)['features'][0]
    if moved.get('needs_review'):
        return None
    return SourceSpan(start=moved['start'], end=moved['end'])


def local_basis(reading, span):
    """按场内相对位置比较，身份在别场的其他指代变化不牵连本场。"""
    def local(item):
        return item['start'] < span.end and span.start < item['end']

    def content(item):
        return {k: v for k, v in item.items() if k not in (
            'start', 'end', 'id', 'references', 'aliases', 'evidence', 'clues')}

    rows = []
    names = {i['identity_id']: i['name'] for i in reading.get('mentions', [])}
    names.update({i['id']: i['name'] for i in reading.get('identities', [])})

    def add(kind, item, owner=None):
        if local(item):
            targets = tuple((key, names.get(key)) for key in item.get('targets', []))
            rows.append((kind, item['start'] - span.start, content(item), owner, targets))

    for kind in ('mentions', 'events', 'references', 'classifications'):
        for item in reading.get(kind, []):
            add(kind, item)
    for item in reading.get('questions', {}).values():
        add('question', item)
    for item in reading.get('blanks', []):
        add('blank', item)
    for person in reading.get('identities', []):
        owner = (person['id'], person['name'])
        add('identity', person, owner)
        for kind in ('aliases', 'references'):
            for item in person.get(kind, []):
                add(kind, item, owner)
    return sorted(rows, key=repr)


def decision_conflicts(draft, scene, mapped, latest):
    """原决定位置无法映射或候选依据变化时，提示核对该处人工选择。"""
    context = draft.contexts.get(scene.id)
    if not context:
        return []
    conflicts = []
    for key in context.decisions:
        old = draft.adopted_understanding.get('questions', {}).get(key)
        if not old:
            # 已明确改编后原疑问可能消失；再次变化时只核对这一处。
            start, end = map(int, key.split('-'))
            span = SourceSpan(start=start, end=end)
            if not mapped or local_basis(draft.adopted_understanding, span) != local_basis(latest, span):
                conflicts.append(key)
            continue
        offset = mapped.start - scene.span.start if mapped else 0
        target = f"{old['start'] + offset}-{old['end'] + offset}"
        new = latest.get('questions', {}).get(target)
        if not mapped or not new or any(old.get(k) != new.get(k) for k in ('excerpt', 'options', 'certainty', 'role')):
            conflicts.append(key)
    return conflicts


async def preview(db, project_id, chapter_id, draft_id, *, lock=False):
    """读取当前任务和等待授权，仅列出实际受影响的指针。"""
    row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
    draft = storyboards.read_draft(row)
    if draft.delivered:
        raise HTTPException(409, '已交付方案保留固定依据')
    chapter = await db.get(Chapter, chapter_id)
    positions = {s.id: position(s.span, draft.raw_text, chapter.raw_text) for s in draft.scenes}
    references = {s.id: [position(r, draft.raw_text, chapter.raw_text) for r in s.references]
                  for s in draft.scenes if s.references}
    latest = storyboards.adopted_understanding(chapter)
    direct = []
    conflicts = {}
    for scene in draft.scenes:
        mapped = positions[scene.id]
        if choices := decision_conflicts(draft, scene, mapped, latest):
            conflicts[scene.id] = choices
        old = [scene.span, *scene.references]
        new = [mapped, *references.get(scene.id, [])]
        if choices or any(not dest or local_basis(draft.adopted_understanding or {}, source) != local_basis(latest, dest)
                          for source, dest in zip(old, new, strict=True)):
            direct.append(scene.id)
    affected = set(direct)
    include_dependents(draft.scenes, affected)
    tasks = {}
    if row.task_ids:
        query = select(Task.id, Task.status, Task.updated_at).where(Task.id.in_(row.task_ids.values()))
        if lock:
            query = query.with_for_update()
        tasks = {key: (status, str(updated)) for key, status, updated in await db.execute(query)}
    version = digest([row.id, row.revision, chapter.raw_text, latest, row.contexts, row.story_names,
                      row.appearances, row.candidate_edits, row.task_ids, row.waiting_authorizations, tasks])
    return SyncPreview(version=version, same_text=draft.raw_text == chapter.raw_text, revision=row.revision,
                       positions=positions, direct=direct, references=references, conflicts=conflicts,
                       dependent=[key for key in positions if key in affected and key not in direct],
                       results=[key for key in draft.retained_scene_ids if key in affected],
                       waiting=[key for key in draft.waiting_scene_ids if key in affected])


def digest(value):
    return sha256(dumps(value, sort_keys=True).encode()).hexdigest()


class SyncRequest(Contract):
    request_id: Identity
    version: Identity
    choices: dict[str, dict[str, Literal['follow', 'adapt']]]


class SyncReceipt(Contract):
    revision: int


async def synchronize(db, project_id, chapter_id, draft_id, body):
    """授权回执按操作分区。重放仅返回首次修订号，客户端另读当前方案。"""
    row = await storyboard_generation.lock_draft(db, project_id, chapter_id, draft_id)
    key = 'sync:' + body.request_id
    fingerprint = digest(body.model_dump())
    if receipt := (row.authorization_receipts or {}).get(key):
        previous, revision_id = receipt.split(':')
        if previous != fingerprint:
            raise HTTPException(409, '同步请求已使用，请重新核对')
        return SyncReceipt(revision=int(revision_id))
    impact = await preview(db, project_id, chapter_id, draft_id, lock=True)
    if impact.version != body.version or not impact.same_text or row.stage not in ('configure', 'division'):
        raise HTTPException(409, '同步依据或影响已变化，请重新核对')
    if {scene: sorted(items) for scene, items in body.choices.items()} != {
            scene: sorted(items) for scene, items in impact.conflicts.items()}:
        raise HTTPException(422, '请逐项核对人工决定冲突')
    latest = storyboards.adopted_understanding(await db.get(Chapter, chapter_id))
    if latest == row.adopted_understanding:
        raise HTTPException(409, '已采用最新理解')
    draft = storyboards.read_draft(row)
    for scene, choices in body.choices.items():
        decisions = draft.contexts[scene].decisions
        for question, action in choices.items():
            choice = decisions.pop(question)
            if action == 'adapt':
                if choice.adapted:
                    decisions[question] = choice
                else:
                    old = draft.adopted_understanding['questions'][question]
                    label = '保留留白' if choice.blank else old['options'][choice.target]
                    decisions[question] = PlanDecision(adapted=True, adaptation=label)
    if body.choices:
        row.contexts = {**row.contexts, **{scene: draft.contexts[scene].model_dump(mode='json') for scene in body.choices}}
    row.adopted_understanding = latest
    invalidate_runs(row, draft.scenes, set(impact.direct))
    row.revision += 1
    row.authorization_receipts = {**(row.authorization_receipts or {}), key: f'{fingerprint}:{row.revision}'}
    row.record_action()
    await db.flush()
    return SyncReceipt(revision=row.revision)
