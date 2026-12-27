"""智能划分任务按分镜草稿修订隔离，候选只在用户确认后成为本次划分。"""

import re
from uuid import UUID

from fastapi import HTTPException
from pydantic import PrivateAttr
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.common import Contract
from app.core.contracts.directing.workspace import DivisionClue, DivisionTaskInput, SourceSpan
from app.models.studio import Chapter
from app.models.task import Task
from app.services.chapters.storyboard_context import DraftShootingNote
from app.services.chapters.storyboard_note_extraction import extracted_notes
from app.services.chapters.storyboards import DivisionEdit, DraftScene, SourceNote, load_draft, read_draft, save_division
from app.services.directing.division_attachments import DraftDivisionResult
from app.services.directing.division_coverage import STRUCTURE_LINE
from app.services.one_shot_agents import CHAPTER_DIVISION
from app.services.one_shot_tasks import submit_one_shot_task


class DivisionAnalysis(Contract):
    """仅提供当前修订的任务及其可编辑候选。"""

    task_id: str
    status: str
    candidates: list[DraftScene]
    review_scene_ids: list[str]
    source_notes: list[SourceNote]
    shooting_notes: list[DraftShootingNote]
    uncertain_scene_ids: list[str]
    retry_reuses_analysis: bool = False
    _clues: dict[str, list[DivisionClue]] = PrivateAttr(default_factory=dict)
    _summaries: dict[str, str] = PrivateAttr(default_factory=dict)


async def submit_analysis(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID, edit: DivisionEdit,
                          accept_duplicate_charge_for: str | None = None):
    """同事务保存进度和受理任务。重放请求复用同一修订的回执。"""
    if edit.stage != 'division':
        raise HTTPException(422, '请在划分场次时发起智能划分')
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(Chapter).where(Chapter.id == chapter_id, Chapter.project_id == project_id)
                         .values(updated_at=Chapter.updated_at))
    draft = await save_division(db, project_id, chapter_id, draft_id, edit, analyzing=True)
    target = f'{draft.id}:{draft.revision}'
    inputs = DivisionTaskInput(chapter_id=chapter_id, script_text=draft.raw_text, source_version=draft.source_version,
                               source_explanations=[item.model_dump(mode='json') for item in draft.current_explanations],
                               division_baseline={}, storyboard_division=True,
                               understanding=draft.adopted_understanding or {}, instruction=(
                                   '依据 understanding 中有效的原文分类、结构标记、人工决定和剧情事件划分场次。'
                                   '明确场号和剧本结构优先，其次时空转换和剧情变化，最后看整体语义。镜号不单独拆场。'
                                   '场次 scenes 保留有画面旁白、闪回、回忆、动作、对白和运镜，勿因标题含说明而排除。'
                                   '归属不明时优先留在场次并标 needs_review。制作说明、背景设定、拍摄要求、连续性说明、'
                                   '跨集说明、待定事项、其他说明分别归入 source_notes 的 production、background、shooting、'
                                   'continuity、cross_episode、pending、other。章末场记回顾不单独成场。穿插在同场动作间的说明同时保留在连续场次摘录中，不能拆场或改变承接。'
                                   '两类摘录分别按原文顺序逐字返回，共同完整覆盖全章。全章仅有说明时 scenes 返回空数组，不虚构场次。'
                                   '在 shooting_notes 中提炼拍摄相关说明，制作版本等无关信息只保留原文。'
                                   'source_numbers 是对应 source_notes 的序号列表，scene_numbers 是适用场次序号列表或 chapter，'
                                   '均从 1 开始。无冲突的明示要求或事实为 explicit，text 须逐字摘自对应说明。'
                                   '新增拍法和推断是 suggestion，待定问题是 pending，与正文冲突是 conflict，不能作为明示事实。'
                                   '核对正文与说明，conflict_excerpt 逐字引用发生冲突的正文，scene_numbers 指明受影响场次。'
                                   '跨集说明仅提炼本集明确的末镜衔接，单独标 handoff，未来剧情标 future，严禁混入衔接。'
                                   '各场 clues 保留称谓、空间、事件、部件与主体、道具变化、连续性和剧情揭示边界。'
                                   'excerpt 逐字引用本场正文，不能引用场记。fact 的 summary 逐字摘自 excerpt，'
                                   'explanation 引用有效 source_explanations 的 explanation_id 和原话。'
                                   '推断标 inference，未决疑问标 question，不作为已知事实。'
                                   '每场 purpose 在 500 字内说明剧情作用、人物身份与别称、空间、道具及前后场连续性，'
                                   '参考相关说明，后场关键物件在首次出现的场次标明，不把推断当作明示事实。'
                                   '仅在原文明示动作延续、时间连续或结束状态依赖时，'
                                   '给出直接前场序号 predecessor_number（从 1 开始，可跨插叙）和简短依据 continuity_reason。'
                                   '仅相邻、同名、同场所、共用资源或关系不确定时不建立承接。'))
    # 仅用户基于失败修订再次提交相同输入时关联原任务。重放仍由当前修订去重。
    previous = await db.scalar(select(Task).where(
        Task.project_id == project_id, Task.kind == CHAPTER_DIVISION.key, Task.target_type == 'storyboard_division',
        Task.target_id == f'{draft.id}:{edit.revision}', Task.status == 'failed').with_for_update())
    # 迟到响应只结算用量，不能撤销已向用户告知的重复计费风险。
    pending = previous and (previous.error_code == 'chapter_request_unknown'
                            or (previous.execution_state or {}).get('request_state') == 'pending')
    if accept_duplicate_charge_for != (previous.id if pending else None):
        raise HTTPException(409, '请核对原划分任务并确认重复计费风险')
    request = edit.model_dump(mode="json")
    if pending:
        request['accept_duplicate_charge_for'] = previous.id
    if previous and ((previous.execution_state or {}).get('analysis') or {}).get('completed') == inputs.understanding:
        # 已采用过补分析的旧方案重试仍沿用同一操作的冻结输入与已用额度。
        inputs.understanding = previous.input_snapshot['agent_input']['understanding']
    if previous and previous.input_snapshot['agent_input'] != inputs.model_dump(mode='json'):
        previous = None
    return await submit_one_shot_task(
        db, retry_of_task_id=previous.id if previous else None,
        operation=CHAPTER_DIVISION, inputs=inputs, request_id=target, request_payload=request, target_type='storyboard_division',
        target_id=target, project_id=project_id, reject_active=True, title='智能划分场次',
        metadata={'chapter_id': chapter_id, 'draft_id': draft.id, 'revision': draft.revision})


def _invalid_links(suggestions):
    """场次从 1 编号。循环中看似指向更早场次的边也要提示核对。"""
    links = {i: scene.predecessor_number for i, scene in enumerate(suggestions, 1)
             if scene.predecessor_number is not None}
    invalid = {i for i, parent in links.items() if not 1 <= parent < i}
    visited = set()
    for start in links:
        path = {}
        current = start
        while current in links and current not in visited and current not in path:
            path[current] = len(path)
            current = links[current]
        if current in path:
            invalid.update(list(path)[path[current]:])
        visited.update(path)
    return invalid


def _cover_structure(raw, task_id, notes):
    """完整结构行作为制作说明，不把带有动作或对白的标题一并排除。"""
    for match in STRUCTURE_LINE.finditer(raw):
        start, end = match.span()
        existing = next((item for item in notes if item.span.start < end and start < item.span.end), None)
        if existing:
            if not existing.manual and start <= existing.span.start and existing.span.end <= end:
                existing.category = 'production'
        else:
            notes.append(SourceNote(id=f'{task_id}:layout:{start}', span=SourceSpan(start=start, end=end),
                                    category='production', manual=False))


def _has_narrative(raw, start, end, notes):
    """只看说明并集之外的非空白文字。"""
    for note in notes:
        if note.span.start >= end:
            break
        if raw[start:note.span.start].strip():
            return True
        start = max(start, note.span.end)
    return bool(raw[start:end].strip())


_SCENE = re.compile(r'^[ \t]*(?:第([零〇一二三四五六七八九十百两\d]+)场|场(?:次)?[：: ]*(\d+)|([0-9]+-\d+)(?![-\d]))', re.MULTILINE)
_SHOT = re.compile(r'\s*(?:第?[\d一二三四五六七八九十]+镜|镜(?:头)?[：: ]*\d+|\d+-\d+-\d+)')


def _check_boundaries(raw, result, notes, current):
    """只合并有镜号或夹注依据的连续片段，保留人工边界并重映射模型的局部编号。"""
    merged = []
    numbers = {}
    cursor = 0
    previous = 0
    last_number = None
    for index, scene in enumerate(result.scenes, 1):
        start = raw.index(scene.excerpt, cursor)
        end = start + len(scene.excerpt)
        headings = _SCENE.findall(scene.excerpt)
        inline = any(cursor <= note.span.start and note.span.end <= start
                     and note.category in ('continuity', 'shooting') for note in notes)
        protected = (previous, cursor) in current or (start, end) in current
        continuation = merged and not headings and (inline or _SHOT.match(scene.excerpt))
        if (continuation and not protected
                and not _has_narrative(raw, cursor, start, notes)
                and _has_narrative(raw, previous, cursor, notes)):
            merged[-1].excerpt = raw[previous:end]
            merged[-1].clues.extend(scene.clues)
            merged[-1].needs_review |= scene.needs_review
        else:
            if headings:
                number = ''.join(headings[0])
                scene.needs_review |= len(headings) > 1 or number == last_number or (
                    number.isdecimal() and last_number is not None and last_number.isdecimal() and int(number) < int(last_number))
                last_number = ''.join(headings[-1])
            merged.append(scene)
            previous = start
        numbers[index] = len(merged)
        cursor = end
    for item in merged:
        item.predecessor_number = numbers.get(item.predecessor_number, item.predecessor_number)
    for note in result.shooting_notes:
        if note.scene_numbers != 'chapter':
            note.scene_numbers = [numbers.get(n, n) for n in note.scene_numbers]
    failed = {numbers[issue.scene_number] for issue in result.attachment_issues
              if issue.status == 'failed' and issue.scene_number in numbers}
    return merged, failed


def _retry_reuses_analysis(task, draft):
    """失败不写回草稿，只向同依据重试提示可复用，不公开中间内容。"""
    if task.status != 'failed' or not ((task.execution_state or {}).get('analysis') or {}).get('completed'):
        return False
    current = read_draft(draft)
    inputs = task.input_snapshot['agent_input']
    return (inputs['script_text'] == current.raw_text and inputs['source_version'] == current.source_version
            and inputs['understanding'] == (current.adopted_understanding or {})
            and inputs['source_explanations'] == [item.model_dump(mode='json') for item in current.current_explanations])


async def current_analysis(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID) -> DivisionAnalysis | None:
    """按 Worker 核验摘录时相同的顺序定位，重复文本从上一场之后查找。"""
    draft = await load_draft(db, project_id, chapter_id, draft_id)
    if not draft.analysis_revision:
        return None
    task = await db.scalar(select(Task).where(
        Task.project_id == project_id, Task.kind == CHAPTER_DIVISION.key, Task.target_type == 'storyboard_division',
        Task.target_id == f'{draft.id}:{draft.analysis_revision}'))
    if not task:
        return None
    candidates = []
    review = []
    uncertain = []
    notes = []
    explanations = []
    if task.status == 'succeeded':
        current = {(item['span']['start'], item['span']['end']): item for item in draft.scenes}
        cursor = 0
        result = DraftDivisionResult.model_validate(task.result)
        prior = {(item['span']['start'], item['span']['end']): SourceNote.model_validate(item)
                 for item in draft.source_notes or []}
        for index, note in enumerate(result.source_notes):
            start = draft.raw_text.index(note.excerpt, cursor)
            cursor = start + len(note.excerpt)
            old = prior.pop((start, cursor), None)
            if old and old.manual:
                notes.append(old)
            else:
                notes.append(SourceNote(id=old.id if old else f'{task.id}:note:{index}',
                                        span=SourceSpan(start=start, end=cursor),
                                        category=note.category, manual=False, needs_review=note.needs_review))
        cursor = 0
        sources = notes.copy()
        notes.extend(note for note in prior.values() if note.manual)
        _cover_structure(draft.raw_text, task.id, notes)
        notes.sort(key=lambda note: note.span.start)
        suggestions, failed_clues = _check_boundaries(draft.raw_text, result, notes, current)
        invalid = _invalid_links(suggestions)
        retained = set()
        for index, scene in enumerate(suggestions):
            start = draft.raw_text.index(scene.excerpt, cursor)
            cursor = start + len(scene.excerpt)
            previous = current.get((start, cursor))
            if previous:
                candidates.append(DraftScene.model_validate({**previous, 'title': scene.title[:255]}))
            else:
                candidates.append(DraftScene(id=f'{task.id}:{index}', title=scene.title[:255],
                                             span=SourceSpan(start=start, end=cursor)))
            candidate = candidates[-1]
            if index + 1 in failed_clues or scene.needs_review or any(clue.kind == 'question' for clue in scene.clues):
                uncertain.append(candidate.id)
            # 同范围沿用身份。旧草稿的实际前场也保留，但不推测其来源。
            manual = candidate.continuity_source == 'manual' or (
                candidate.predecessor_id and candidate.continuity_source is None)
            if manual and (not candidate.predecessor_id or candidate.predecessor_id in retained):
                retained.add(candidate.id)
                continue
            retained.add(candidate.id)
            reason = (scene.continuity_reason or '').strip()
            parent = scene.predecessor_number
            if manual or index + 1 in invalid or (parent is not None and not reason):
                review.append(candidate.id)
                parent = None
            predecessor = candidates[parent - 1].id if parent else None
            if predecessor != candidate.predecessor_id:
                candidate.continuity_text = None
            candidate.predecessor_id = predecessor
            candidate.continuity_source = 'smart' if predecessor else None
            candidate.continuity_reason = reason[:255] if predecessor else None
        explanations = extracted_notes(task.id, result.shooting_notes, draft.raw_text, sources, candidates)
        clues = {item.id: scene.clues for item, scene in zip(candidates, suggestions, strict=True)}
        purposes = {item.id: scene.purpose for item, scene in zip(candidates, suggestions, strict=True)
                    if len(scene.purpose) <= 500 and not scene.needs_review}
        removed = {scene.id for scene in candidates if not _has_narrative(
            draft.raw_text, scene.span.start, scene.span.end, notes)}
        if removed:
            candidates = [scene for scene in candidates if scene.id not in removed]
            for scene in candidates:
                if scene.predecessor_id in removed:
                    scene.predecessor_id = scene.continuity_source = scene.continuity_text = scene.continuity_reason = None
                    review.append(scene.id)
            explanations = [note for note in explanations if not removed.intersection(note.scene_ids or [])]
    analysis = DivisionAnalysis(task_id=task.id, status=task.status, candidates=candidates, review_scene_ids=review,
                                retry_reuses_analysis=_retry_reuses_analysis(task, draft),
                                source_notes=notes, uncertain_scene_ids=uncertain, shooting_notes=explanations)
    if candidates:
        analysis._clues = {item.id: clues[item.id] for item in candidates}
        analysis._summaries = {item.id: purposes[item.id] for item in candidates if item.id in purposes}
    return analysis
