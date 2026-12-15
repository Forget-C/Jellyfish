"""将模型的局部编号还原为同一份分镜草稿的说明出处与场次范围。"""
from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select

from app.core.contracts.directing.common import Contract, Identity
from app.core.contracts.directing.workspace import DivisionNoteSuggestion, NoteExtractionInput, NoteExtractionResult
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
        ids = None
        if item.scene_numbers != 'chapter':
            if not item.scene_numbers or any(number < 1 or number > len(scenes) for number in item.scene_numbers):
                continue
            ids = [scenes[number - 1].id for number in dict.fromkeys(item.scene_numbers)]
        explicit = (item.kind == 'explicit'
                    and not any(note.needs_review or note.category == 'pending' for note in linked)
                    and any(item.text in raw_text[note.span.start:note.span.end] for note in linked))
        result.append(DraftShootingNote(
            id=f'{task_id}:explain:{index}', text=item.text, extracted_text=item.text, source='check', explicit=explicit,
            scene_ids=ids, source_note_ids=[note.id for note in linked], choice='adopt' if explicit else 'review'))
    return result


class ExtractionSelection(Contract):
    """独立提炼只接受同一草稿的说明身份。"""

    source_note_ids: list[Identity] = Field(min_length=1)
    revision: int = Field(ge=0)


class ExtractionPreview(Contract):
    """本次提炼的新候选，应用前不改写草稿。"""

    status: str
    notes: list[DraftShootingNote] = Field(default_factory=list)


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
