"""将模型的局部编号还原为同一份分镜草稿的说明出处与场次范围。"""
import re

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select

from app.core.contracts.directing.common import Contract, Identity
from app.core.contracts.directing.workspace import DivisionNoteSuggestion, NoteExtractionInput, NoteExtractionResult, SourceSpan
from app.models.task import Task
from app.services.one_shot_agents import NOTE_EXTRACTION
from app.services.one_shot_tasks import submit_one_shot_task
from app.services.chapters.storyboard_context import DraftShootingNote


def extracted_notes(task_id, suggestions, raw_text, sources, scenes):
    """只有可逐字核实的明确要求可直接生效。无出处、无效范围和制作版本不进入解释。"""
    result = []
    for index, item in enumerate(suggestions):
        if any(number < 1 or number > len(sources) for number in item.source_numbers):
            continue
        linked = [sources[number - 1] for number in dict.fromkeys(item.source_numbers)]
        if any(note.category == 'production' for note in linked):
            continue
        cross_episode = any(note.category == 'cross_episode' for note in linked)
        if item.kind == 'future' or cross_episode and (item.kind != 'handoff' or not scenes):
            continue
        ids = None
        if item.scene_numbers != 'chapter':
            if not item.scene_numbers or any(number < 1 or number > len(scenes) for number in item.scene_numbers):
                continue
            ids = [scenes[number - 1].id for number in dict.fromkeys(item.scene_numbers)]
        if item.kind == 'handoff':
            if not scenes:
                continue
            ids = [scenes[-1].id]
        conflict = None
        if item.kind == 'conflict' or item.conflict_excerpt:
            affected = [scene.span for scene in scenes if ids is None or scene.id in ids]
            for span in affected:
                start = raw_text.find(item.conflict_excerpt, span.start, span.end)
                if item.conflict_excerpt and start >= 0:
                    conflict = SourceSpan(start=start, end=start + len(item.conflict_excerpt))
                    break
            if not conflict and affected:
                conflict = affected[0]
        explicit = (item.kind in ('explicit', 'handoff') and not conflict
                    and not any(note.needs_review or note.category == 'pending' for note in linked)
                    and any(item.text in raw_text[note.span.start:note.span.end] for note in linked))
        result.append(DraftShootingNote(
            id=f'{task_id}:explain:{index}', text=item.text, extracted_text=item.text, source='check', explicit=explicit,
            conflict_span=conflict, scene_ids=ids, source_note_ids=[note.id for note in linked], choice='adopt' if explicit else 'review'))
    return result


class ExtractionSelection(Contract):
    """独立提炼只接受同一草稿的说明身份。"""

    source_note_ids: list[Identity] = Field(min_length=1)
    revision: int = Field(ge=0)


class ExtractionPreview(Contract):
    """本次提炼的新候选，应用前不改写草稿。"""

    status: str
    notes: list[DraftShootingNote] = Field(default_factory=list)


def scene_evidence(draft, notes):
    """按场次提供与所选说明有相同词片的正文句子，排除穿插说明。"""
    terms = {draft.raw_text[i:i + 2] for note in notes for i in range(note.span.start, note.span.end - 1)
             if draft.raw_text[i:i + 2].isalnum()}
    result = []
    for scene in draft.scenes:
        snippets = []
        for match in re.compile(r'[^。！？\n]+').finditer(draft.raw_text, scene.span.start, scene.span.end):
            if any(note.span.start < match.end() and note.span.end > match.start() for note in draft.source_notes):
                continue
            sentence = match.group()
            if any(sentence[i:i + 2] in terms for i in range(len(sentence) - 1)):
                snippets.append(sentence[:300])
                if len(snippets) == 5:
                    break
        result.append(snippets)
    return result


async def submit_extraction(db, project_id, draft, selection, request_id):
    """固定说明原文和场次顺序，不将其他说明、手写解释或整章内容传给模型。"""
    if draft.stage != 'configure' or draft.revision != selection.revision:
        raise HTTPException(409, '请刷新后核对当前划分')
    keys = set(selection.source_note_ids)
    notes = [item for item in draft.source_notes if item.id in keys]
    if len(notes) != len(selection.source_note_ids):
        raise HTTPException(422, '请核对选择的说明')
    inputs = NoteExtractionInput(
        selected_notes=[DivisionNoteSuggestion(excerpt=draft.raw_text[note.span.start:note.span.end],
                                              category=note.category, needs_review=note.needs_review) for note in notes],
        scene_evidence=scene_evidence(draft, notes),
        scene_titles=[scene.title for scene in draft.scenes])
    return await submit_one_shot_task(
        db, operation=NOTE_EXTRACTION, inputs=inputs, request_id=request_id.hex, project_id=project_id,
        target_type='storyboard_note_extraction', target_id=draft.id, reject_active=True,
        metadata={'source_version': draft.source_version}, request_payload=selection.model_dump(mode='json'),
        title='提炼拍摄解释')


async def extraction_preview(db, project_id, draft, task_id):
    """迟到结果不能指向重划后的场次，重复结果不覆盖人工编辑或排除决定。"""
    task = await db.scalar(select(Task).where(Task.id == task_id, Task.project_id == project_id,
        Task.kind == NOTE_EXTRACTION.key, Task.target_type == 'storyboard_note_extraction', Task.target_id == draft.id))
    if not task:
        raise HTTPException(404, '提炼任务不存在')
    selection = task.input_snapshot['agent_request']
    if draft.revision != selection['revision']:
        raise HTTPException(409, '草稿已更新，请重新提炼')
    notes = []
    if task.status == 'succeeded':
        result = NoteExtractionResult.model_validate(task.result)
        sources = [item for item in draft.source_notes if item.id in selection['source_note_ids']]
        for note in extracted_notes(task.id, result.shooting_notes, draft.raw_text, sources, draft.scenes):
            if not any(set(old.source_note_ids) == set(note.source_note_ids) and note.text in (old.text, old.extracted_text)
                       for old in [*draft.shooting_notes, *notes]):
                notes.append(note)
        if len(draft.shooting_notes) + len(notes) > 100:
            raise HTTPException(422, '拍摄解释过多，请核对已有解释')
    return ExtractionPreview(status=task.status, notes=notes)
