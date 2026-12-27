"""独立检查位置正文，另行授权后仅提修正候选，禁止重绑引用。"""
import json
from pathlib import Path
from typing import Literal

from fastapi import HTTPException
from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select

from app.models.task import Task
from app.schemas.studio.shooting_plans import PositionPrompt
from app.services.generation_canvas.assistant_skills import skill_catalog
from app.services.chapters.direction_agent import DirectionResult
from app.services.chapters.plan_writing import Reply, writing_scope
from app.services.chapters.shooting_plans import detail
from app.services.chapters.storyboard_draft import _can_retry, _control, _read_and_propose
from app.services.directing.errors import DirectingOutputError


async def review_scope(db, chapter, plan, body):
    """仅投影明确授权的位置，使用与编写相同的正式设计和素材验证。"""
    drafts = body.prompt_review
    if body.writing or body.suggestion or len({row.position_id for row in drafts}) != len(drafts):
        raise HTTPException(422, '请单独授权不重复的正文位置')
    view = detail(plan)
    videos = [*view.video_positions, *(v for alt in view.alternatives for v in alt.positions)]
    rows = []
    for draft in drafts:
        if len(drafts) > 1 and (draft.purpose != 'segment' or draft.approach_id != drafts[0].approach_id):
            raise HTTPException(422, '请选择同一拍法的连续片段')
        scope = await writing_scope(db, chapter, plan, body.model_copy(update={'writing': draft}))
        row = scope.storyboard['writing']
        position = row['position']
        if rows and position['start_seconds'] != rows[-1]['position']['end_seconds']:
            raise HTTPException(422, '请按时间顺序选择连续片段')
        if draft.purpose == 'segment':
            row['neighbors'] = [v.model_dump(mode='json', exclude={'image_inputs': True, 'segment': {'bridge': {'file_id'}}})
                                for v in videos if v.shot_id == draft.shot_id and v.approach_id == draft.approach_id
                                and (v.end_seconds == position['start_seconds'] or v.start_seconds == position['end_seconds'])]
        rows.append(row)
    originals = {d.position_id: [ref.model_dump(mode='json') for ref in d.references] for d in drafts}
    scope.storyboard = dict(prompt_review=rows, original=originals)
    scope.scenes = [dict(items=[dict(id=d.position_id) for d in drafts])]
    return scope


class Finding(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, str_min_length=1)
    position: str
    category: Literal['技术错误', '等待素材', '设计冲突', '可选建议']
    layer: Literal['正文', '引用', '规划', '镜头', '专业', '剧本']
    location: str
    evidence: str
    impact: str
    reference: int | None = Field(None, ge=1, strict=True)


class Report(BaseModel, extra='forbid'):
    findings: list[Finding]


def review_prompts(llm, scope):
    """只允许报告本次审查的位置及其实际素材序号。"""
    if scope.storyboard.get("inspection"):
        return correct_prompt(llm, scope)
    reply, _ = _read_and_propose(llm, scope, 'plan-prompt-review', '逐份独立审查，不改稿。')
    try:
        report = Report.model_validate_json(reply.text)
    except ValidationError as error:
        raise DirectingOutputError('请逐项提供位置、分类、归属、依据及影响') from error
    positions = {row['position']['position']['position_id']: row for row in scope.storyboard['prompt_review']}
    for item in report.findings:
        if (item.position not in positions or (item.layer == '引用' and not item.reference)
                or (item.reference and item.reference > len(positions[item.position]['references']))):
            raise DirectingOutputError('审查位置或素材序号超出授权')
    findings = report.model_dump(exclude_none=True)['findings']
    for item in findings:
        if 'reference' in item:
            item['source'] = scope.storyboard['original'][item['position']][item['reference'] - 1]
    _control(llm, scope, None, frozenset(positions))
    return DirectionResult(target=scope.target, status='candidate', excerpt='、'.join(positions),
                           text=f'独立审查发现 {len(report.findings)} 项，不代表可提交制作',
                           prompt_review=findings)


async def correction_scope(db, chapter, plan, body):
    """从本人原审查还原正文和相邻片段。章锁内按回执和问题去重。"""
    from app.services.chapters.plan_direction import owned_direction_task
    auth = body.prompt_correction
    task = await owned_direction_task(db, chapter, plan, auth.review_id)
    snapshot = task.input_snapshot
    findings = task.result.get('prompt_review') or []
    if body.prompt_review or not snapshot['agent_request'].get('prompt_review') or auth.index >= len(findings):
        raise HTTPException(422, '请选择独立审查中的一项')
    if plan.revision != snapshot['task_public_metadata']['revision']:
        raise HTTPException(409, '请重新审查当前方案')
    issue = {k: v for k, v in findings[auth.index].items() if k != 'source'}
    if issue['layer'] not in ('正文', '引用') or issue['category'] in ('等待素材', '可选建议'):
        raise HTTPException(422, '仅能修正正文或引用错误，请回所属层处理')
    prior = Task.input_snapshot['agent_request']['prompt_correction']
    if await db.scalar(select(Task.id).where(
            Task.project_id == chapter.project_id, Task.target_id == plan.id,
            prior['review_id'].as_string() == task.id, prior['index'].as_integer() == auth.index)):
        raise HTTPException(409, '本问题已授权修正，请查看已有回执')
    drafts = [PositionPrompt.model_validate(d) for d in snapshot['agent_request']['prompt_review']]
    scope = await review_scope(db, chapter, plan, body.model_copy(update={'prompt_review': drafts}))
    draft = next(d for d in drafts if d.position_id == issue['position'])
    scope.storyboard.update(review=True, inspection=dict(correction=issue, retry=auth.retry),
                            original=dict(draft=draft.model_dump(mode='json'), count=len(findings)))
    return scope


class Recheck(Report):
    resolved: bool = Field(strict=True)
    progress: str | None = None
    evidence: str | None = None
    decision: str | None = None


def _retry_basis(check, issue, row, candidate):
    """只认原问题中新增落实的字句或正式拍法引文，不以 JSON 字段名称充当依据。"""
    quote = (check.progress or check.evidence or '').strip()
    if len(quote) < 2 or quote in row['text'] or (check.progress and check.evidence):
        return None
    stated = any(quote in issue[key] for key in ('location', 'evidence', 'impact'))
    if check.progress:
        return quote if stated and quote in candidate else None
    if not stated and quote not in candidate and any(quote in (v or '') for v in row['shot'].values()):
        return quote
    return None


def correct_prompt(llm, scope):
    """修正只提供整份候选，独立复核原问题和新增阻断后才允许比较。"""
    board = scope.storyboard
    draft = board['original']['draft']
    count = board['original']['count']
    position = draft['position_id']
    row = next(p for p in board['prompt_review'] if p['position']['position']['position_id'] == position)
    codes = [r['code'] for r in row['references']]
    issue = board['inspection']['correction']
    previous = draft['text']
    instruction = '仅修正本次批准的一项。'
    solved = 0
    for attempt in (1, 2):
        answer, check = _attempt(llm, scope, instruction, codes)
        if check.findings:
            reason = '新增问题：' + '、'.join(
                f'{f.layer} {f.position} {f.location} {f.evidence} {f.impact}' for f in check.findings)
            break
        if check.decision:
            reason = '需创作者决定：' + check.decision
            break
        changed = answer.text.strip() not in (previous.strip(), draft['text'].strip())
        if changed and check.resolved:
            solved = 1
            reason = answer.check
            break
        if attempt == 2:
            reason = '已达两次上限，请人工核对'
            break
        if not board['inspection']['retry']:
            reason = '未授权再次修正'
            break
        quote = _retry_basis(check, issue, row, answer.text)
        if not changed or not quote:
            reason = '无进展或有效新依据'
            break
        if not llm.budget.recovering and not _can_retry(llm.budget):
            reason = '追加修正与复查余量不足'
            break
        previous = answer.text
        instruction = '仅继续同一问题，上次候选与复查依据：' + json.dumps([previous, quote], ensure_ascii=False)
    _control(llm, scope, None, frozenset(item['id'] for item in scope.scenes[0]['items']))
    summary = f'发现 {count} · 解决 {solved} · 仍存 {count-solved} · 新增 {len(check.findings)}'
    return DirectionResult(target=scope.target, status='candidate' if solved else 'blocked', excerpt=position,
                           text=f"{summary} · {issue['location']} · {reason}",
                           writing=dict(draft, text=answer.text) if solved else None)


def _attempt(llm, scope, instruction, codes):
    """先读设计，再改稿，最后以独立上下文复查原问题及相邻衔接。"""
    board = scope.storyboard
    reply, _ = _read_and_propose(llm, scope, 'plan-prompt-correction', instruction)
    try:
        answer = Reply.model_validate_json(reply.text)
        if answer.codes != codes or any(code in answer.text for code in codes):
            raise DirectingOutputError('请保持授权引用及其顺序')
        skill = skill_catalog(Path(__file__).with_name('skills'))['plan-prompt-review']
        payload = dict(candidate=answer.text, correction=board['inspection']['correction'], prompts=board['prompt_review'])
        if not llm.budget.recovering:
            _control(llm, scope, 'model')
        llm.budget.storyboard_followups = 0
        review = llm.invoke([SystemMessage(content=skill.instructions()),
                             HumanMessage(content=json.dumps(payload, ensure_ascii=False))])
        return answer, Recheck.model_validate_json(review.text)
    except ValidationError as error:
        raise DirectingOutputError('修正或复查不完整，保留原稿') from error
