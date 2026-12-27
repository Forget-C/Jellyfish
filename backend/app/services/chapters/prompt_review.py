"""在独立任务内只读检查位置正文，禁止模型改写或重绑引用。"""
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.services.chapters.direction_agent import DirectionResult
from app.services.chapters.plan_writing import writing_scope
from app.services.chapters.shooting_plans import detail
from app.services.chapters.storyboard_draft import _control, _read_and_propose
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
