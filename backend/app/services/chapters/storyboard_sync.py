"""按需比较当前正式章节与单个未交付方案，锁内复核后只更新本方案。"""
from hashlib import sha256
from json import dumps
from typing import Literal

from pydantic import Field
from sqlalchemy import select
from fastapi import HTTPException

from app.core.contracts.directing.common import Contract, Identity
from app.core.contracts.directing.workspace import SourceSpan
from app.models.task import Task
from app.models.studio import Chapter
from app.services.chapters import revision, storyboard_generation, storyboards
from app.services.chapters.storyboard_context import PlanDecision, SceneContext, include_dependents, invalidate_runs
from app.services.chapters.storyboard_objects import load_object_statuses, scene_key


class SyncPreview(Contract):
    """位置按原文字符计数，无法可靠定位时留空供人工核对。"""

    version: str
    same_text: bool
    latest_text: str
    unresolved: list[str]
    revision: int
    positions: dict[str, SourceSpan | None]
    references: dict[str, list[SourceSpan | None]]
    conflicts: dict[str, list[str]]
    direct: list[str]
    candidate_losses: list[str]
    dependent: list[str]
    results: list[str]
    waiting: list[str]


def position(span, before, after):
    """复用章节改稿的唯一摘录和上下文消歧规则。"""
    if before == after:
        return span
    # 场次区间允许包含新插入的空白；只映射两端，旧任务复用仍要求逐字一致。
    if ''.join(before.split()) == ''.join(after.split()):
        positions = dict(zip((i for i, char in enumerate(before) if not char.isspace()),
                             (i for i, char in enumerate(after) if not char.isspace()), strict=True))
        if span.start in positions and span.end - 1 in positions:
            return SourceSpan(start=positions[span.start], end=positions[span.end - 1] + 1)
    # 同步预演只需要原句的位置，语义影响由场次同步单独核对。
    quote = before[span.start:span.end]
    start = revision.locate_quote(after, quote, revision.quote_context(before, span.start, span.end))
    return None if start is None else SourceSpan(start=start, end=start + len(quote))


def unchanged_text(before, source, after, dest):
    """只有逐字一致的区间才可复用旧任务内的相对坐标。"""
    return bool(dest and before[source.start:source.end] == after[dest.start:dest.end])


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


def decision_conflicts(draft, scene, locations, latest):
    """原决定位置无法映射或候选依据变化时，提示核对该处人工选择。"""
    context = draft.contexts.get(scene.id)
    if not context:
        return []
    conflicts = []
    for key in context.decisions:
        dest = locations[key]
        if not dest or not locations[span_key(scene.span)]:
            conflicts.append(key)
            continue
        old = draft.adopted_understanding.get('questions', {}).get(key)
        if not old:
            # 已明确改编后原疑问可能消失；再次变化时只核对这一处。
            start, end = map(int, key.split('-'))
            span = SourceSpan(start=start, end=end)
            if local_basis(draft.adopted_understanding, span) != local_basis(latest, dest):
                conflicts.append(key)
            continue
        new = latest.get('questions', {}).get(span_key(dest))
        if not new or any(old.get(k) != new.get(k) for k in ('excerpt', 'options', 'certainty', 'role')):
            conflicts.append(key)
    return conflicts


def explanation_basis(items, span):
    """只比较本场命中的解释，等距平移不改变采用依据。"""
    return {(item['start'] - span.start if item.get('start') is not None else None,
             item['excerpt'], item['text'].strip()) for item in items
            if item.get('start') is None or item['start'] < span.end and span.start < item['end']}


async def preview(db, project_id, chapter_id, draft_id):
    """读取当前任务和等待授权，仅列出实际受影响的指针。"""
    row = await storyboards.load_draft(db, project_id, chapter_id, draft_id)
    return await compute_preview(db, project_id, chapter_id, row, storyboards.read_draft(row), lock=False)


async def compute_preview(db, project_id, chapter_id, row, draft, *, lock):
    """同步时复用锁内核查的草稿与候选批次，避免再次读取时依据发生变化。"""
    if draft.delivered:
        raise HTTPException(409, '已交付方案保留固定依据')
    chapter = await db.get(Chapter, chapter_id)
    locations = {span_key(span): position(span, draft.raw_text, chapter.raw_text) for span in ranges(draft)}
    # 同一摘录在旧版出现多次而新版只剩一处，不能把多个原位置合并到一个目标。
    sources = {}
    for key, dest in locations.items():
        if dest:
            sources.setdefault(span_key(dest), []).append(key)
    for keys in sources.values():
        if len(keys) > 1:
            locations.update(dict.fromkeys(keys))
    positions = {s.id: locations[span_key(s.span)] for s in draft.scenes}
    contexts = dict(draft.contexts)
    for scene in draft.scenes:
        context = contexts.get(scene.id)
        mapped = positions[scene.id]
        if not context or not unchanged_text(draft.raw_text, scene.span, chapter.raw_text, mapped):
            continue
        # 完整场次已可靠映射时，场内重复代词可按相对位置平移。
        delta = mapped.start - scene.span.start
        for key in context.decisions:
            start, end = map(int, key.split('-'))
            locations[key] = SourceSpan(start=start + delta, end=end + delta)
    references = {s.id: [locations[span_key(r)] for r in s.references] for s in draft.scenes if s.references}
    unresolved = [key for key, dest in locations.items() if not dest]
    latest = storyboards.adopted_understanding(chapter)
    previous_notes = [note.model_dump(mode='json') for note in draft.current_explanations]
    latest_notes = storyboards.storyboard_explanations(chapter)
    direct = []
    conflicts = {}
    for scene in draft.scenes:
        mapped = positions[scene.id]
        if choices := decision_conflicts(draft, scene, locations, latest):
            conflicts[scene.id] = choices
        old = [scene.span, *scene.references]
        new = [mapped, *references.get(scene.id, [])]
        changed_notes = (draft.raw_text != chapter.raw_text and mapped and
                         explanation_basis(previous_notes, scene.span) != explanation_basis(latest_notes, mapped))
        if choices or changed_notes or any(
                not unchanged_text(draft.raw_text, source, chapter.raw_text, dest)
                or local_basis(draft.adopted_understanding or {}, source) != local_basis(latest, dest)
                for source, dest in zip(old, new, strict=True)):
            direct.append(scene.id)
    candidate_losses = []
    if draft.raw_text != chapter.raw_text:
        await load_object_statuses(db, project_id, draft)
        for scene in draft.scenes:
            dest = positions[scene.id]
            if scene.id in draft.object_task_ids and not unchanged_text(
                    draft.raw_text, scene.span, chapter.raw_text, dest):
                candidate_losses.append(scene.id)
    affected = set(direct)
    include_dependents(draft.scenes, affected)
    tasks = {}
    if row.task_ids:
        query = select(Task.id, Task.status, Task.updated_at).where(Task.id.in_(row.task_ids.values()))
        if lock:
            query = query.with_for_update()
        tasks = {key: (status, str(updated)) for key, status, updated in await db.execute(query)}
    version = digest([row.id, row.revision, chapter.raw_text, latest, chapter.source_explanations, row.contexts, row.story_names,
                      row.appearances, row.candidate_edits, row.task_ids, row.waiting_authorizations, tasks, candidate_losses])
    return SyncPreview(latest_text=chapter.raw_text, unresolved=sorted(unresolved),
                       version=version, same_text=draft.raw_text == chapter.raw_text, revision=row.revision,
                       positions=positions, direct=direct, candidate_losses=candidate_losses, references=references, conflicts=conflicts,
                       dependent=[key for key in positions if key in affected and key not in direct],
                       results=[key for key in draft.retained_scene_ids if key in affected],
                       waiting=[key for key in draft.waiting_scene_ids if key in affected])


def digest(value):
    return sha256(dumps(value, sort_keys=True).encode()).hexdigest()


class SyncRequest(Contract):
    request_id: Identity
    version: Identity
    redivide: bool = False
    reviewed: dict[str, SourceSpan] = Field(default_factory=dict)
    choices: dict[str, dict[str, Literal['follow', 'adapt']]]


class SyncReceipt(Contract):
    revision: int


async def synchronize(db, project_id, chapter_id, draft_id, body):
    """授权回执按操作分区。重放仅返回首次修订号，客户端另读当前方案。"""
    row = await storyboard_generation.lock_draft(db, project_id, chapter_id, draft_id)
    key = 'sync:' + body.request_id
    fingerprint = digest(body.model_dump())
    if receipt := (row.authorization_receipts or {}).get(key):
        storyboard_generation.verify_receipt(db, row, key)
        previous, revision_id = receipt.split(':')
        if previous != fingerprint:
            raise HTTPException(409, '同步请求已使用，请重新核对')
        return SyncReceipt(revision=int(revision_id))
    draft = storyboards.read_draft(row)
    impact = await compute_preview(db, project_id, chapter_id, row, draft, lock=True)
    if impact.version != body.version or row.stage not in ('configure', 'division'):
        raise HTTPException(409, '同步依据或影响已变化，请重新核对')
    chapter = await db.get(Chapter, chapter_id)
    latest = storyboards.adopted_understanding(chapter)
    if body.redivide:
        if impact.same_text or body.choices or body.reviewed or not chapter.raw_text.strip():
            raise HTTPException(422, '请核对重新划分的正文与操作')
        row.stage = 'division'
        row.raw_text = chapter.raw_text
        row.scenes, row.source_notes, row.shooting_notes = [], [], []
        row.contexts, row.candidate_edits, row.appearances, row.story_names = {}, {}, {}, {}
        row.organization_state = row.shot_corrections = row.temporary_edits = None
        row.analysis_revision = None
    else:
        if not impact.same_text:
            contexts = dict(draft.contexts)
            for scene in draft.scenes:
                if scene.id in impact.candidate_losses:
                    if context := contexts.get(scene.id):
                        context.candidate_key = None
                elif scene.id in draft.object_task_ids:
                    # 保留场次相对坐标及原批次关联，不改写历史任务或候选快照。
                    contexts.setdefault(scene.id, SceneContext()).candidate_key = scene_key(draft, scene)
            draft.contexts = contexts
        apply_increment(row, draft, impact, body, latest)
    if not impact.same_text:
        row.source_explanations = storyboards.storyboard_explanations(chapter)
        if row.canvas_id:
            # 即使没有再次生成，创建中的画布也必须采用新的整章原文。
            await storyboard_generation.generation_target(db, project_id, chapter_id, row, storyboards.read_draft(row))
    row.adopted_understanding = latest
    invalidate_runs(row, draft.scenes, set(impact.positions if body.redivide else impact.direct))
    row.revision += 1
    storyboard_generation.record_initiator(db, row, key)
    row.authorization_receipts = {**(row.authorization_receipts or {}), key: f'{fingerprint}:{row.revision}'}
    row.record_action()
    await db.flush()
    return SyncReceipt(revision=row.revision)


def span_key(span):
    return f'{span.start}-{span.end}'


def ranges(draft):
    for scene in draft.scenes:
        yield scene.span
        yield from scene.references
        if context := draft.contexts.get(scene.id):
            for key in context.decisions:
                start, end = map(int, key.split('-'))
                yield SourceSpan(start=start, end=end)
    for note in draft.source_notes:
        yield note.span
    for note in draft.shooting_notes:
        if note.scope:
            yield note.scope
        if note.conflict_span:
            yield note.conflict_span


def relocate_draft(row, draft, impact, reviewed, latest):
    """同一处原文共用一次核对结果，所有范围通过检查后才替换草稿正文。"""
    raw = impact.latest_text

    def move(span):
        dest = reviewed.get(span_key(span)) or position(span, draft.raw_text, raw)
        if not dest or dest.end > len(raw) or not raw[dest.start:dest.end].strip():
            raise HTTPException(422, '请核对改稿后的原文范围')
        return dest

    end = 0
    for scene in draft.scenes:
        old = scene.span
        scene.span = move(old)
        if scene.span.start < end:
            raise HTTPException(422, '场次重叠或顺序变化，请重新划分')
        if scene.shooting_strategy == 'original' and not storyboards.original_shots(raw, latest, scene.span.model_dump()):
            raise HTTPException(422, '原稿镜号已失效，请核对拍摄方式')
        end = scene.span.end
        scene.references = [move(ref) for ref in scene.references]
        if context := draft.contexts.get(scene.id):
            decisions = {}
            for key, choice in context.decisions.items():
                a, b = map(int, key.split('-'))
                delta = scene.span.start - old.start
                if not unchanged_text(draft.raw_text, old, raw, scene.span):
                    dest = move(SourceSpan(start=a, end=b))
                    if not scene.span.start <= dest.start < dest.end <= scene.span.end:
                        raise HTTPException(422, '请在本场范围内核对改编位置')
                    target = span_key(dest)
                else:
                    target = f'{a + delta}-{b + delta}'
                if target in decisions:
                    raise HTTPException(422, '改编位置冲突，请重新核对')
                decisions[target] = choice
            context.decisions = decisions
    for note in draft.source_notes:
        note.span = move(note.span)
    for note in draft.shooting_notes:
        if note.scope:
            note.scope = note.scope.model_copy(update=move(note.scope).model_dump())
            note.excerpt = raw[note.scope.start:note.scope.end]
        if note.conflict_span:
            note.conflict_span = move(note.conflict_span)
    row.scenes = [scene.model_dump(mode='json') for scene in draft.scenes]
    row.source_notes = [note.model_dump(mode='json') for note in draft.source_notes]
    row.shooting_notes = [note.model_dump(mode='json') for note in draft.shooting_notes]
    row.analysis_revision = None
    row.raw_text = raw


def apply_increment(row, draft, impact, body, latest):
    if {scene: sorted(items) for scene, items in body.choices.items()} != {
            scene: sorted(items) for scene, items in impact.conflicts.items()}:
        raise HTTPException(422, '请逐项核对人工决定冲突')
    if impact.same_text and latest == row.adopted_understanding:
        raise HTTPException(409, '已采用最新理解')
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
    if set(body.reviewed) != set(impact.unresolved):
        raise HTTPException(422, '请逐项核对未定位的原文范围')
    if not impact.same_text:
        relocate_draft(row, draft, impact, body.reviewed, latest)
    if body.choices or not impact.same_text:
        row.contexts = {**(row.contexts or {}), **{key: item.model_dump(mode='json')
                                                   for key, item in draft.contexts.items()}}
