"""按需比较当前正式章节与单个未交付方案，不写入草稿或启动任务。"""
from fastapi import HTTPException

from app.core.contracts.directing.common import Contract
from app.core.contracts.directing.workspace import SourceSpan
from app.models.studio import Chapter
from app.services.chapters import revision, storyboards
from app.services.chapters.storyboard_context import include_dependents


class SyncPreview(Contract):
    """位置按原文字符计数，无法可靠定位时留空供人工核对。"""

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
        old = draft.adopted_understanding['questions'][key]
        offset = mapped.start - scene.span.start if mapped else 0
        target = f"{old['start'] + offset}-{old['end'] + offset}"
        new = latest.get('questions', {}).get(target)
        if not mapped or not new or any(old.get(k) != new.get(k) for k in ('excerpt', 'options', 'certainty', 'role')):
            conflicts.append(key)
    return conflicts


async def preview(db, project_id, chapter_id, draft_id):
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
    return SyncPreview(positions=positions, direct=direct, references=references, conflicts=conflicts,
                       dependent=[key for key in positions if key in affected and key not in direct],
                       results=[key for key in draft.retained_scene_ids if key in affected],
                       waiting=[key for key in draft.waiting_scene_ids if key in affected])
