"""在本轮审查授权内逐卡给出候选，不写画布、不重新分配引用或生成媒体。"""
from contextlib import nullcontext
from hashlib import sha256
import json
from typing import Literal

from fastapi import HTTPException
from langchain_core.messages import HumanMessage
from pydantic import BaseModel, Field, ValidationError

from app.services.generation_canvas.assistant_execution import preview_repair
from app.services.generation_canvas.assistant_stream import invoke_with_reply


GUIDANCE = """仅返回 JSON {"findings":[{"card_id":"当前所选卡","segment_id":"已有片段 ID",
"layer":"正文或引用或镜头或规划或可选建议或等待素材","evidence":"问题位置、依据和影响"}]}。
每卡只将首个可修正问题交给后续修正。设计取舍或上游问题单独列出。"""


class Finding(BaseModel, extra='forbid'):
    card_id: str
    segment_id: str
    layer: Literal['正文', '引用', '镜头', '规划', '可选建议', '等待素材']
    evidence: str = Field(min_length=1, max_length=1000)


class Report(BaseModel, extra='forbid'):
    findings: list[Finding] = Field(max_length=24)


class Candidate(BaseModel, extra='forbid', str_strip_whitespace=True):
    text: str = Field(min_length=1, max_length=8000)


class Check(BaseModel, extra='forbid'):
    resolved: bool = Field(strict=True)
    progress: str | None = None
    evidence: str | None = None
    decision: str | None = None
    findings: list[str] = Field(default_factory=list)


def retry_basis(check, issue, original, candidate, design):
    """沿用方案侧引文规则。原问题新落实的字句或新发现的正式设计引文才能支持追加。"""
    quote = (check.progress or check.evidence or '').strip()
    if len(quote) < 2 or quote in original or (check.progress and check.evidence):
        return None
    if check.progress:
        return quote if quote in issue.evidence and quote in candidate else None
    if quote not in issue.evidence and quote not in candidate and any(quote in text for text in design):
        return quote
    return None


async def corrections(raw, context, limit, agent, budget, checkpoint):
    """复核只接收锁定范围和本次候选。逐项保留成功结果，未决外发不自动重试。"""
    try:
        report = Report.model_validate_json(raw)
    except ValidationError:
        return '审查结果格式不完整，未修正，请人工核对。'
    if not checkpoint or not context or context.scope != 'selection' or not 1 <= len(context.target_card_ids) <= 2:
        return '请在当前卡或相邻两段内重新审查，未修正。'
    targets = {card['id']: card for card in context.cards if card['id'] in context.target_card_ids
               and card['type'] in ('model.image', 'model.video')}
    positions = {}
    for shot in context.cards:
        if shot['type'] != 'direction.shot':
            continue
        for plan in [shot, *shot.get('alternatives', [])]:
            for position in plan.get('production_positions', []):
                for link in shot.get('productions', []):
                    if link.get('position_id') == position['position_id'] and link['model_card_id'] in targets:
                        positions[link['model_card_id']] = {k: v for k, v in position.items()
                                                          if k in ('intent', 'start', 'end', 'handoff') and v}

    async def ask(label, instruction, payload):
        # 同一问题换请求号或改写诊断措辞都不能获得第三次修正。
        issue = payload['issue']
        key = sha256(json.dumps([issue['card_id'], issue['segment_id'], issue['layer'],
                                 payload['attempt'], label]).encode()).hexdigest()
        recorded = await checkpoint.correction_receipt(key)
        if recorded is not None:
            return recorded
        message = HumanMessage(content=label + '：' + instruction + '\n' + json.dumps(payload, ensure_ascii=False))
        async with budget.timeout():
            with preview_repair('semantic') if label == '修正候选' else nullcontext():
                result = await invoke_with_reply(agent, {'messages': [message]}, None, None)
        return await checkpoint.correction_receipt(key, result['messages'][-1].text.strip())

    used = set()
    rows = []
    prompts = {key: item['prompt']['segments'] for key, item in targets.items()}
    for issue in report.findings:
        key = issue.card_id
        if key not in targets:
            rows.append('忽略选区外的问题。')
            continue
        rows.append(f'{key} · {issue.segment_id} · {issue.layer} · {issue.evidence}')
        if issue.layer not in ('正文', '引用') or key in used:
            rows.append('仅供核对，未修正。')
            continue
        segment = next((s for s in prompts[key] if s['id'] == issue.segment_id), None)
        if not segment or segment['kind'] != ('text' if issue.layer == '正文' else 'reference'):
            rows.append('片段与问题不匹配，未修正。')
            continue
        used.add(key)
        original = segment.get('text', '')
        previous, quote = original, None
        for attempt in range(1, limit + 1):
            payload = dict(card_id=key, issue=issue.model_dump(), attempt=attempt, prompts=prompts,
                           positions=positions, previous=previous, quote=quote)
            try:
                answer = await ask('修正候选', '仅修改目标片段表达或已有引用的用法，保留引用身份、顺序和其他片段。'
                                   '只返回 {"text":"候选表述"}。', payload)
                candidate = Candidate.model_validate_json(answer).text
                response = await ask('独立复核', '核实同一问题和相邻衔接。只返回 JSON，resolved 为布尔值，'
                                     '新增问题写 findings 数组，人工决定写 decision。progress 引用新落实的原问题字句，'
                                     '或 evidence 引用新发现的设计原文。', {**payload, 'candidate': candidate})
                check = Check.model_validate_json(response)
            except ValidationError:
                rows.append('修正或复核回执不完整，请人工核对。')
                break
            except HTTPException:
                raise
            except Exception:
                rows.append('修正请求未完成，请核实原请求，已停止。')
                return '\n\n'.join(rows)
            if check.findings or check.decision:
                rows.append('需人工核对：' + (check.decision or '、'.join(check.findings)))
                break
            if candidate in (original.strip(), previous.strip()):
                rows.append('未取得进展，停止修正。')
                break
            if check.resolved:
                rows.append(f'第 {attempt} 次复核通过，候选：{candidate}')
                break
            if attempt == limit:
                rows.append('已达两次上限，请人工核对。' if limit == 2 else '未授权再次修正。')
                break
            quote = retry_basis(check, issue, original, candidate, positions.get(key, {}).values())
            if not quote:
                rows.append('没有有效新依据或实质进展，停止修正。')
                break
            previous = candidate
    return '\n\n'.join(rows) or '未发现需修正的问题。'
