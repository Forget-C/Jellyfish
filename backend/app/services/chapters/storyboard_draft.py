"""单场分镜只提交待审稿，不能通过专业决定写入正式方案。"""
import asyncio
import json
import re
from itertools import groupby
from pathlib import Path
from typing import Literal
from uuid import uuid4

from langchain.agents.middleware import ModelResponse, wrap_model_call
from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, Field, ValidationError

from app.agent_execution import (
    BasisCheck, BudgetLayer, CallLedger, CallRef, Eligibility, ExecutionBudget, ExecutionContext,
    ExecutionFeedback, ExecutionPolicy, ExecutionRules, ModelCheck, WorkRequest, admit, check_budget,
)
from app.models.task import Task
from app.schemas.studio.shot_content import ShotContent
from app.schemas.studio.shooting_plans import ShotSourceRange
from app.services.chapters.shot_constraints import timing_deviation
from app.services.chapters.shot_designs import changes_original
from app.services.chat.harness import build_chat_agent
from app.services.directing.errors import DirectingOutputError
from app.services.generation_canvas.assistant_skills import skill_catalog


class DraftShot(ShotContent):
    """未采用镜头仅使用本场条目引用，模型不能指定正式镜头编号。"""
    item_ids: list[str] = Field(min_length=1)
    source_ranges: dict[str, ShotSourceRange] = Field(default_factory=dict, exclude_if=lambda v: not v)


class Draft(BaseModel, extra='forbid'):
    shots: list[DraftShot] = Field(min_length=1)


def _control(llm, scope, kind, covered=frozenset()):
    """每次申请都重核原 Worker、版本与工具资格。用方案已有累计判定，仅由宿主持久化扣费。"""
    budget = llm.budget

    async def check(db):
        task = await db.get(Task, budget.task_id)
        snapshot = task.input_snapshot
        meta = snapshot['task_public_metadata']
        original = snapshot['agent_input']
        authorized = frozenset(row['id'] for scene in original['scenes'] for row in scene['items'])
        items = frozenset(row['id'] for scene in scope.scenes for row in scene['items'])
        principal = db.access.principal
        context = ExecutionContext(
            principal=principal, carrier='task', carrier_id=task.id, operation_id=task.id,
            goal='storyboard_draft', scope=items, authorized_scope=authorized, claim_id=budget.worker_id,
            basis=f"{task.target_id}:{meta['revision']}:{scope.target}",
            supports_tools=meta.get('storyboard_model') == snapshot['model_execution_basis']['model_id'])
        inspection = scope.storyboard.get('inspection', {})
        rounds = 2 if inspection.get('retry') else int(bool(inspection.get('correction')))
        policy = ExecutionPolicy(requests=budget.requests, tools=max(1, rounds), corrections=rounds, requires_tools=True)
        admission = admit(context, policy)
        limits = dict(requests=budget.requests, tools=budget.task_limits['tools'], corrections=budget.task_limits['corrections'])
        layer = BudgetLayer(limits, {key: budget.usage[key] for key in limits})
        operation = BudgetLayer({key: budget.operation_limits[key] for key in limits}, layer.settled)
        rules = ExecutionRules(admission, CallLedger(ExecutionBudget({'task': layer, 'operation': operation})))
        facts = Eligibility(principal=principal, operation_id=task.id, scope=items, current_claim=task.worker_instance_id,
                            access=task.status == 'running' and not task.cancel_requested_at,
                            approved=meta['target'] == scope.target and bool(snapshot['agent_request'].get('storyboard')))
        basis = BasisCheck(version_current=True, references_current=original == scope.model_dump(mode='json'),
                           model=ModelCheck(snapshot['model_execution_basis']['model_name'], budget.model, True))
        work = None
        if kind:
            ref = CallRef(uuid4().hex, budget.worker_id, kind, items)
            work = WorkRequest(ref, tool_value='inference' if kind == 'tool' else None)
        feedback = ExecutionFeedback(covered, deliverable=covered, agent_ended=not kind)
        return rules.decide(facts, basis, feedback, work=work).decision

    # 分镜、接点与编写候选的回执仅供核对。领取、工具、追加修正和采用仍须检查依据。
    receipt = kind is None and (
        scope.storyboard.get('writing') or scope.storyboard.get('structure')
        or (scope.storyboard.get('review') and not scope.storyboard.get('inspection'))
        or (scope.storyboard.get('inspection') or {}).get('correction')
    )
    verification = budget.verify(check, recording_result=True) if receipt else budget.verify(check)
    decision = asyncio.run_coroutine_threadsafe(verification, llm.loop).result()
    if kind and decision.action == 'continue':
        return None
    if not kind and decision.action == 'finish' and decision.outcome:
        if decision.outcome.goal_met or (scope.storyboard.get('review') and decision.outcome.completed):
            return sorted(decision.outcome.completed)
    raise DirectingOutputError(f'分镜依据或额度不足，需核对未覆盖的条目 {decision.reason}')


def _read_and_propose(llm, scope, skill_name, instruction):
    """Deep Agent 限定一次只读查阅和一次提交，共用方案 Worker 的外发及恢复控制。"""
    feedback = scope.model_dump_json(exclude={'storyboard': {'original', 'neighbors'}})

    @tool
    def read_direction_scope() -> str:
        """读取本场正式剧本和已采用的专业设计。"""
        if not llm.budget.recovering:
            _control(llm, scope, 'tool')
            llm.tool()
        return feedback

    skill = skill_catalog(Path(__file__).with_name('skills'))[skill_name]
    prompt = SystemMessage(content=skill.instructions())
    tools = [convert_to_openai_tool(read_direction_scope)]

    @wrap_model_call
    def decide(request, _handler):
        reading = len(request.messages) == 1
        if not reading and (len(request.messages) != 3 or not isinstance(request.messages[-1], ToolMessage)
                            or request.messages[-1].content != feedback):
            raise DirectingOutputError('未读到本场分镜依据')
        if not llm.budget.recovering:
            _control(llm, scope, 'model')
        correction = skill_name in ("plan-shot-correction", "plan-prompt-correction")
        review = correction or (skill_name == "plan-storyboard" and scope.storyboard.get('review'))
        llm.budget.storyboard_followups = int(reading) + int(bool(review)) + int(bool(scope.storyboard.get('arrange')))
        reply = llm.invoke([prompt, *request.messages], tools=tools,
                           semantic=not reading and correction)
        expected = 'tool_calls' if reading else 'stop'
        if reply.invalid_tool_calls or reply.response_metadata.get('finish_reason', expected) != expected:
            raise DirectingOutputError('分镜提交不完整')
        if reading:
            if len(reply.tool_calls) != 1:
                raise DirectingOutputError('须查阅一次本场依据')
            call = reply.tool_calls[0]
            if call['name'] != read_direction_scope.name or call['args'] or not call.get('id'):
                raise DirectingOutputError('分镜查阅超出授权范围')
        elif reply.tool_calls:
            raise DirectingOutputError('查阅后仅可提交本场分镜')
        return ModelResponse(result=[reply])

    agent = build_chat_agent(llm.model, tools=[read_direction_scope], middleware=[decide], system_prompt=prompt.content)
    return agent.invoke({'messages': [HumanMessage(content=instruction)]})['messages'][-1], prompt


def generate_structure(llm, scope):
    """复用同一工具、预算与 Worker 归属检查，只有明确结构授权才进入。"""
    from app.services.chapters.shot_structure import suggest
    reply, _ = _read_and_propose(llm, scope, "plan-structure", "请仅提出一次指定的结构建议。")
    proposal = suggest(scope, reply.text)
    _control(llm, scope, None, frozenset(row["id"] for row in scope.scenes[0]["items"]))
    return proposal


def generate_draft(llm, scope):
    """返回候选镜头（仅审查时为空）、执行裁决和审查结果。

    仅在核实进展且获准时追加一次修正。恢复重放沿用原调用额度，
    新请求须留足复查余量。第二轮未通过时保留首轮候选并合并问题。
    """
    inspection = scope.storyboard.get('inspection')
    name = 'plan-shot-review' if inspection else 'plan-storyboard'
    instruction = '调用 read_direction_scope 查阅一次，仅审查 inspection。' if inspection else '请完成本场文字分镜草案。'
    correction = (inspection or {}).get('correction')
    if correction:
        name = 'plan-shot-correction'
        instruction = '调用 read_direction_scope 查阅一次，仅补本镜遗漏。'
    reply, prompt = _read_and_propose(llm, scope, name, instruction)
    if inspection:
        coverage = inspection['coverage']
        if correction:
            shots, review = _correct(llm, scope, reply.text, inspection)
            if review.progress:
                if not inspection.get('retry'):
                    review.findings[-1].next_step = '未授权再次修正'
                elif llm.budget.recovering or _can_retry(llm.budget):
                    prior = json.dumps(dict(candidate=shots[0].model_dump(), progress=review.progress),
                                       ensure_ascii=False)
                    second, _ = _read_and_propose(llm, scope, name, instruction + '仅剩一次。上次候选及复查资料：' + prior)
                    updated, checked = _correct(llm, scope, second.text, inspection, previous_shots=shots)
                    if updated and checked.complete and not checked.findings:
                        shots, review = updated, checked
                    else:
                        review.findings.extend(checked.findings)
                        reason = '候选重复，' if not updated and not checked.findings else ''
                        review.findings[-1].next_step = reason + '已达两次修正上限，请人工核对'
                else:
                    review.findings[-1].next_step = '追加修正与必要复查余量不足'
            return shots, _control(llm, scope, None, frozenset(coverage)), review
        gaps = _coverage_gaps(scope, coverage) if inspection['focus'] in ('all', 'coverage') else []
        review = _read_review(reply, gaps, coverage)
        return [], _control(llm, scope, None, frozenset(coverage)), review
    if scope.storyboard.get('arrange'):
        shots = _detail(llm, scope, reply.text, prompt)
    else:
        shots = _validate(scope, reply.text)
    covered = frozenset(key for shot in shots for key in shot.item_ids)
    review = review_draft(llm, scope, shots) if scope.storyboard.get('review') else None
    return shots, _control(llm, scope, None, covered), review


def _can_retry(budget):
    """整轮申请须同时留出查阅、提交和独立复查。实际外发仍按完整输入逐次核对。"""
    report = budget.report()
    used = report['task']['used']
    need = dict(requests=3, tools=1, corrections=1, input=max(3, used['input']), output=max(3, used['output']))
    layers = {key: BudgetLayer({k: report[key]['limits'][k] for k in need},
                               {k: report[key]['used'][k] for k in need}) for key in ('task', 'operation')}
    return budget.remaining_seconds > 0 and check_budget(ExecutionBudget(layers), need).reason == 'allow'


def _correct(llm, scope, text, inspection, previous_shots=None):
    """仅服务端组装候选，不能用模型提供的编号或整镜覆盖原稿。"""
    original = inspection['shots'][0]
    field = 'sound' if inspection['focus'] == 'sound' else 'picture'
    try:
        proposal = json.loads(text)
    except ValueError:
        proposal = {}
    addition = proposal.get('append') if isinstance(proposal, dict) else None
    previous = original.get(field, '')
    if (not isinstance(addition, str) or not addition.strip() or set(proposal) != {'append'}
            or addition.strip() in previous):
        reason = proposal.get('decision') if isinstance(proposal, dict) else None
        finding = Finding(target=original['item_ids'][0], position=1, severity='uncertain',
                          basis=inspection['correction'], reason=reason.strip() if isinstance(reason, str)
                          and reason.strip() else '没有独立有效的补充', impact='原稿保持不变', next_step='请人工取舍')
        return [], DraftReview(findings=[finding], complete=False)
    candidate = DraftShot.model_validate(original, extra='ignore').model_dump()
    candidate[field] = '；'.join(filter(None, (previous, addition.strip())))
    shots = [DraftShot.model_validate(candidate)]
    if shots == previous_shots:
        return [], DraftReview(findings=[], complete=False)
    _checkpoint(llm, shots, [])
    review = review_draft(llm, scope, shots)
    if not review.complete and not review.findings:
        review.findings.append(Finding(target=original['item_ids'][0], position=1, severity='uncertain',
                                       basis=inspection['correction'], reason='未能确认问题已完全解决',
                                       impact='原稿保持不变', next_step='没有可核实的新依据或进展，请人工核对候选与邻镜'))
    return shots, review


def _validate(scope, text):
    try:
        draft = Draft.model_validate_json(text)
    except ValidationError as exc:
        raise DirectingOutputError('分镜草案格式无效') from exc
    allowed = {item['id']: item for item in scope.scenes[0]['items']}
    for shot in draft.shots:
        if len(set(shot.item_ids)) != len(shot.item_ids) or not allowed.keys() >= set(shot.item_ids):
            raise DirectingOutputError('请只引用本场有效条目')
        if shot.source_ranges and set(shot.source_ranges) != set(shot.item_ids):
            raise DirectingOutputError('请逐条对应本镜实际承担的声画范围')
        for key in shot.item_ids:
            if (allowed[key]['attributes'].get('shot_number') and key not in scope.storyboard.get('redo_ids', [])
                    and changes_original(allowed[key], shot.model_dump())):
                raise DirectingOutputError('需确认原稿拍摄要求变化')
        if shot.staging:
            participants = {p['id'] for item in scope.scenes[0]['items'] if item['id'] in shot.item_ids
                            for p in item['participants'] if set(p.get('modes', [])) != {'mentioned'}}
            if any(player.participant_id not in participants for player in shot.staging.players):
                raise DirectingOutputError('请只安排本镜实际参与者')
    return draft.shots


class Position(BaseModel, extra='forbid', str_strip_whitespace=True):
    item_ids: list[str] = Field(min_length=1)
    beat: str = Field(min_length=1)
    before: str = Field(min_length=1)
    after: str = Field(min_length=1)


class Arrangement(BaseModel, extra='forbid'):
    order: list[Position] = Field(min_length=1)


def _arrangement(scope, text):
    """锁定安排后才决定批次，保护原稿条目的相对位置和镜数。"""
    try:
        order = Arrangement.model_validate_json(text).order
    except ValidationError as exc:
        raise DirectingOutputError('镜头安排不完整') from exc
    items = scope.scenes[0]['items']
    keys = [key for pos in order for key in pos.item_ids]
    if set(keys) != {item['id'] for item in items} or any(len(set(p.item_ids)) != len(p.item_ids) for p in order):
        raise DirectingOutputError('镜头安排未覆盖本场或引用越界')
    protected = [item['id'] for item in items if item['attributes'].get('shot_number')
                 and item['id'] not in scope.storyboard['redo_ids']]
    if ([key for key in keys if key in protected] != protected
            or any(len(set(pos.item_ids).intersection(protected)) > 1 for pos in order)):
        raise DirectingOutputError('请先确认原稿镜数或顺序变化')
    if any(a.after != b.before for a, b in zip(order, order[1:])):
        raise DirectingOutputError('镜头安排的前后状态不衔接')
    return [pos.model_dump() for pos in order]


def _detail(llm, scope, text, prompt):
    """按相邻叙事动作提交。沿用 Worker 的逐次回包检查点，恢复时顺序复验。"""
    order = _arrangement(scope, text)
    batches = [[i for i, _ in group] for _, group in groupby(enumerate(order, 1), lambda pair: pair[1]['beat'])]
    shots = []
    while batches:
        positions = batches.pop(0)
        payload = dict(basis=scope.model_dump(mode='json', exclude={'storyboard': {'neighbors'}}), order=order, positions=positions,
                       previous=shots[-1].model_dump() if shots else None)
        if not llm.budget.recovering:
            _control(llm, scope, 'model')
        llm.budget.storyboard_followups = len(batches) + 1
        reply = llm.invoke([prompt, HumanMessage(content=json.dumps(payload, ensure_ascii=False))])
        reason = reply.response_metadata.get('finish_reason', 'stop')
        if reason == 'length' and len(positions) > 1:
            split = len(positions) // 2
            batches[:0] = [positions[:split], positions[split:]]
            continue
        if reason != 'stop' or reply.tool_calls or reply.invalid_tool_calls:
            raise DirectingOutputError(f'第 {positions[0]} 镜起未完整提交')
        batch = _validate(scope, reply.text)
        if [shot.item_ids for shot in batch] != [order[i-1]['item_ids'] for i in positions]:
            raise DirectingOutputError('细化不能改变已安排的镜头和条目')
        shots.extend(batch)
        _checkpoint(llm, shots, [position for group in batches for position in group])
    return shots


def _checkpoint(llm, shots, remaining):
    """仅保存校验过的候选。接管时按原始回包重验，不回退已公开的进度。"""
    if llm.budget.recovering:
        return
    checkpoint = dict(shots=[shot.model_dump(mode='json') for shot in shots], remaining=remaining)
    llm.budget.analysis = dict(draft_checkpoint=checkpoint)
    asyncio.run_coroutine_threadsafe(llm.budget.persist(None), llm.loop).result()


class Finding(BaseModel, extra='forbid', str_strip_whitespace=True, str_min_length=1):
    """位置仅指向同一不可变任务回执内的候选，不能作为正式镜头标识。"""
    target: str
    position: int = Field(strict=True, ge=0)
    severity: Literal['error', 'conflict', 'uncertain', 'risk', 'suggestion']
    basis: str
    reason: str
    impact: str
    next_step: str


class DraftReview(BaseModel):
    progress: str | None = Field(None, exclude=True)
    evidence: str | None = Field(None, exclude=True)
    findings: list[Finding]
    complete: bool


def _timing_findings(scope, shots, coverage):
    """只核对本场及条目，不把整个方案的时长要求施加到单场草案。"""
    for key, limit in scope.requirements.get('timings', {}).items():
        if not key or not (exact := limit.get('exact')):
            continue
        scene = key == scope.target
        positions = list(range(1, len(shots) + 1)) if scene else coverage.get(key, [])
        rows = [shots[i - 1] for i in positions]
        if deviation := timing_deviation(rows, set(coverage) if scene else {key}, exact):
            yield Finding(target=key, position=0 if scene else positions[0],
                          severity='uncertain' if deviation['review'] else 'error',
                          basis=f'要求 {exact:g} 秒', reason=deviation['reason'],
                          impact=deviation['impact'], next_step=deviation['step'])


def _coverage_gaps(scope, coverage):
    return [Finding(target=item['id'], position=0, severity='error', basis=item['text'],
                    reason='缺少承担镜头', impact='剧本内容未覆盖', next_step='在相邻位置补镜或并入已有镜头')
            for scene in scope.scenes for item in scene['items'] if not coverage[item['id']]]


def independent_review(llm, scope, skill_name, payload):
    """分镜与正文复查共用受控请求，使用独立上下文且不追加确认。"""
    skill = skill_catalog(Path(__file__).with_name('skills'))[skill_name]
    if not llm.budget.recovering:
        _control(llm, scope, 'model')
    llm.budget.storyboard_followups = 0
    return llm.invoke([SystemMessage(content=skill.instructions()),
                       HumanMessage(content=json.dumps(payload, ensure_ascii=False))])


def review_draft(llm, scope, shots):
    """新上下文只读取授权材料与结构化候选，不沿用生成者的消息。"""
    coverage = {item['id']: [] for item in scope.scenes[0]['items']}
    for index, shot in enumerate(shots, 1):
        for key in shot.item_ids:
            coverage[key].append(index)
    checks = dict(coverage=coverage, seconds=sum(shot.duration for shot in shots))
    gaps = _coverage_gaps(scope, coverage)
    gaps.extend(Finding(target=shot.item_ids[0], position=index, severity='error', basis='一镜关联多个条目',
                        reason='未分配各条声画范围', impact='无法核实交接位置', next_step='逐项补齐声画范围')
                for index, shot in enumerate(shots, 1) if len(shot.item_ids) > 1 and not shot.source_ranges)
    gaps.extend(_timing_findings(scope, shots, coverage))
    for side, neighbor in scope.storyboard.get('neighbors', {}).items():
        if neighbor is None:
            position = 1 if side == 'before' else len(shots)
            gaps.append(Finding(target=shots[position-1].item_ids[0], position=position, severity='uncertain',
                                basis='跨场共用镜', reason='相邻镜头超出查阅范围', impact='未核对交接',
                                next_step='请人工核对相邻镜头'))
    correction = scope.storyboard.get('inspection', {}).get('correction')
    if correction:
        checks['correction'] = correction
    checks['findings'] = [gap.model_dump() for gap in gaps]
    payload = dict(checks=checks, basis=scope.model_dump(mode='json'), shots=[shot.model_dump() for shot in shots])
    reply = independent_review(llm, scope, 'plan-shot-review', payload)
    review = _read_review(reply, gaps, coverage, correction)
    if None in scope.storyboard.get('neighbors', {}).values():
        review.complete = False
    if review.progress or review.evidence:
        inspection = scope.storyboard['inspection']
        field = 'sound' if inspection['focus'] == 'sound' else 'picture'
        candidate = getattr(shots[0], field)
        if quote := review.evidence:
            known = [correction, candidate, *(row['candidate'] or '' for row in inspection.get('attempts', []))]
            if _new_detail(quote, scope.scenes[0]['items'], correction, known):
                review.progress = '新依据：' + quote
        elif quote := review.progress:
            if not (len(quote) >= 2 and quote in correction and quote in candidate
                    and quote not in inspection['shots'][0].get(field, '')):
                review.progress = None
    return review


def _new_detail(quote, items, correction, known):
    """仅自动承认能在原句中直接核实的补充，其他语义交人判断。

    从正式条目取完整数量，避免从“十一声”截取“一声”。数量必须紧邻
    原遗漏对象，且同一引文同时包含这两部分，不能靠别句补足新颖性。
    """
    for item in items:
        text = item['text']
        if quote not in text:
            continue
        for match in re.finditer(r'[零〇一二三四五六七八九十百两\d]+(?:声|次|下|步|秒|遍)', text):
            detail = match.group()
            if any(detail in value for value in known):
                continue
            left = text[max(0, match.start()-2):match.start()]
            right = text[match.end():match.end()+2]
            for target, fact in ((left, left + detail), (right, detail + right)):
                if len(target) == 2 and target.isalnum() and target in correction and fact in quote:
                    return True
    return False


def _read_review(reply, gaps, coverage, correction=None):
    review = DraftReview(findings=gaps, complete=False)
    if reply.tool_calls or reply.invalid_tool_calls or reply.response_metadata.get('finish_reason', 'stop') != 'stop':
        return review
    try:
        data = json.loads(reply.text)
    except ValueError:
        return review
    if not isinstance(data, dict) or not isinstance(data.get('findings'), list):
        return review
    if correction:
        if not gaps and data.get('resolved') is False and data['findings'] == []:
            if set(data) == {'findings', 'resolved', 'progress'} and isinstance(data['progress'], str):
                review.progress = data['progress'].strip()
            if set(data) == {'findings', 'resolved', 'evidence'} and isinstance(data['evidence'], str):
                review.evidence = data['evidence'].strip()
        review.complete = data.pop('resolved', None) is True and set(data) == {'findings'}
    else:
        review.complete = set(data) == {'findings'}
    for row in data['findings']:
        try:
            finding = Finding.model_validate(row)
        except ValidationError:
            review.complete = False
            continue
        if finding.target not in coverage or finding.position not in (coverage[finding.target] or [0]):
            review.complete = False
            continue
        review.findings.append(finding)
    return review
