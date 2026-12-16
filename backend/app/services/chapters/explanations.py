"""章节原意解释的校验与有效依据；不改变原文范围身份。"""
from hashlib import sha256
import json

from fastapi import HTTPException
from app.schemas.source_explanations import chapter_basis_version, SOURCE_POLICY_VERSION


def source_version(text: str) -> str:
    """与章节现有正文版本计算保持一致。"""
    return sha256(text.encode()).hexdigest()


def validate_explanations(items: list[dict], text: str) -> None:
    """允许保留旧版本待复核解释，当前版本的片段必须可唯一定位。"""
    identities = [item['id'] for item in items]
    if len(identities) != len(set(identities)):
        raise HTTPException(422, '原文解释身份不能重复')
    version = source_version(text)
    for item in items:
        if not item['text'].strip():
            raise HTTPException(422, '原文解释不能为空')
        excerpt = item['excerpt']
        if item['source_version'] != version:
            continue
        start, end = item.get('start'), item.get('end')
        if start is not None or end is not None:
            if start is None or end is None or not excerpt or not 0 <= start < end <= len(text) or text[start:end] != excerpt:
                raise HTTPException(422, '解释范围与当前原文摘录不匹配')
        elif excerpt and text.count(excerpt) != 1:
            raise HTTPException(422, '重复摘录请明确选择原文位置')


def explanation_basis(chapter) -> dict:
    """任务固定有效解释及独立摘要，不读取或改写历史任务。"""
    version = source_version(chapter.raw_text)
    items = [item for item in (chapter.source_explanations or []) if item['source_version'] == version and item.get('policy_version') == SOURCE_POLICY_VERSION]
    return {'items': items, 'version': explanation_digest(items)}


def explanation_digest(items: list[dict]) -> str:
    """按实际传入任务的解释范围计算摘要。"""
    return source_version(json.dumps(items, ensure_ascii=False, sort_keys=True, separators=(',', ':')))


def storyboard_explanations(chapter) -> list[dict]:
    """固定同版有效原意解释。仅有唯一摘录的历史条目也要定位到整章坐标。"""
    result = []
    for item in explanation_basis(chapter)['items']:
        if item.get('kind') == 'normal':
            continue
        if item.get('excerpt') and item.get('start') is None:
            start = chapter.raw_text.index(item['excerpt'])
            item = {**item, 'start': start, 'end': start + len(item['excerpt'])}
        result.append(item)
    return result


def scene_explanations(draft, scene) -> list[dict]:
    """只发送全章解释和与本场实际相交的解释，不能依靠同名词匹配。"""
    return [item.model_dump(mode='json') for item in draft.current_explanations
            if item.start is None or (item.start < scene.span.end and scene.span.start < item.end)]


async def lock_explanation_update(db, chapter_id: str, expected: str):
    """保存解释前锁定章节并核对读取基线。"""
    from sqlalchemy import select
    from app.models.studio import Chapter
    chapter = await db.scalar(select(Chapter).where(Chapter.id == chapter_id).with_for_update().execution_options(populate_existing=True))
    if chapter is None:
        raise HTTPException(404, '章节不存在')
    if chapter_basis_version(chapter.raw_text, chapter.source_explanations, chapter.source_classifications,
                             chapter.source_identities) != expected:
        raise HTTPException(409, '章节原文或解释已更新，请重新读取后保存')
    return chapter


def selected_notes(notes, scene):
    """仅选择已采用或委托设计、适用于本场且未被排除的解释。"""
    return [note for note in notes if note.choice in ('adopt', 'delegate') and scene.id not in note.excluded
            and (note.scene_ids is None or scene.id in note.scene_ids)
            and (not note.scope or note.scope.start < scene.span.end and scene.span.start < note.scope.end)]


def camera_note(text):
    """摄影表达仅作拍摄参考，不单独作为对象身份线索。"""
    return any(word in text.lower() for word in (
        '色调', '灯光', '摄影', '机位', '打光', '镜头', '景别', '运镜', 'lighting', 'camera angle', 'color grading'))


def object_explanations(draft, scene):
    """提取和归组共用本场有效的原意解释。"""
    return [item for item in scene_explanations(draft, scene) if not camera_note(item['text'])]


def identity_basis(explanations, notes):
    """比较依据内容与原文位置，不把解释顺序或记录编号变化当作身份变化。"""
    positions = sorted((item.get('start') or 0, item.get('end') or 0, item['text'].strip())
                       for item in explanations if not camera_note(item['text']))
    return source_version(json.dumps([positions, sorted(notes)], ensure_ascii=False))


def object_notes(draft, scene):
    """确认过的身份和场记说明辅助理解对象，拍法、跨集与未决信息不参与身份判断。"""
    excluded = {item.id for item in draft.source_notes
                if item.category in ('production', 'cross_episode', 'pending', 'shooting')}
    return [note.text for note in selected_notes(draft.shooting_notes, scene)
            if note.choice == 'adopt' and not excluded.intersection(note.source_note_ids)
            and not camera_note(note.text)]


def scene_narrative(draft, scene):
    """保留场内正文的原始偏移，让穿插说明仅通过有效解释参与对象提取和归组。"""
    start, end = scene.span.start, scene.span.end
    text = draft.raw_text[start:end]
    for note in draft.source_notes:
        left, right = max(start, note.span.start), min(end, note.span.end)
        if left < right:
            text = text[:left - start] + ' ' * (right - left) + text[right - start:]
    return text


def invalidate_division_evidence(row, draft, **changes):
    """解释变化仅使依赖它的本场判断待补查，逐字事实仍可复用。"""
    proposed = draft.model_copy(update=changes)
    contexts = dict(row.contexts or {})
    for scene in draft.scenes:
        context = draft.contexts.get(scene.id)
        if not context or not (context.division_summary or context.division_clues):
            continue
        if identity_basis(object_explanations(draft, scene), object_notes(draft, scene)) != identity_basis(
                object_explanations(proposed, scene), object_notes(proposed, scene)):
            saved = dict(contexts[scene.id])
            saved.pop('division_summary', None)
            saved['division_clues'] = [item for item in saved.get('division_clues', []) if item['kind'] == 'fact']
            contexts[scene.id] = saved
    row.contexts = contexts


def division_evidence(context, narrative, explanations, scene):
    """提取与整理共用仍有原文或有效解释支持的划分线索。"""
    clues_for_scene = []
    if context and context.division_clues:
        labels = {'fact': '原文明示', 'explanation': '有效解释', 'inference': '推断，需核实'}
        for clue in context.division_clues:
            if clue.kind == 'question' or clue.excerpt not in narrative:
                continue
            if clue.kind == 'explanation' and not any(
                    note['id'] == clue.explanation_id and clue.summary in note['text'] for note in explanations):
                continue
            clues_for_scene.append({'summary': f'{labels[clue.kind]}：{clue.summary}',
                                    'evidence': [{'scene_id': scene.id, 'excerpt': clue.excerpt}]})
    elif context and context.division_summary:
        clues_for_scene.append({'summary': context.division_summary,
                                'evidence': [{'scene_id': scene.id, 'excerpt': narrative.strip()}]})
    return clues_for_scene
