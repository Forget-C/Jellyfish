"""全文身份初判。仅开放授权的查证工具。"""
import json
from pathlib import Path
import re
from typing import Literal
from uuid import uuid4

from langchain.agents.middleware import ModelResponse, wrap_model_call
from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.core.contracts.source_analysis import AnalysisResult
from app.core.story_attributes import validate
from app.schemas.source_explanations import PRONOUNS
from app.services.chapters.analysis_scope import automatic_classification, covered, restrict
from app.services.chapters.confirmation_review import protect_fields
from app.services.chapters.identity_clues import IdentityClues, previous_rows
from app.services.chapters.identity_groups import connected_groups, resolve_groups
from app.services.chapters.source_agent import SearchArgs
from app.services.chapters.source_evidence import Evidence, Exploration
from app.services.chapters.source_lookup import check_segment_lookup
from app.services.chat.harness import build_chat_agent
from app.services.directing.errors import DirectingOutputError
from app.services.generation_canvas.assistant_skills import skill_catalog
from app.services.story_facts.source_units import source_units


class Quote(BaseModel):
    """模型只给原文出处，业务建立引用。"""
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    unit: int = Field(ge=1)
    excerpt: str = Field(min_length=1)


class Alias(Quote):
    """稳定称谓可在单元内重复。出现序号从一开始。"""
    occurrence: int | None = Field(None, ge=1)
    conditions: dict[Literal['speaker', 'relationship', 'time', 'place', 'stage'], str] = {}


class Citation(Quote):
    """身份及空清单均需说明依据。"""
    reason: str = Field(min_length=1)


class StoryRole(Citation):
    """同一出处限定阶段、适用范围和特征。"""
    name: str = Field(min_length=1)
    scope: str = Field(min_length=1)
    traits: list[str] = []


class Candidate(Citation):
    """建立身份须有名称与共用类型。"""
    name: str = Field(min_length=1)
    attributes: dict
    evidence: list[Citation] = []
    aliases: list[Alias] = []
    roles: list[StoryRole] = []
    role_questions: list[Citation] = []


class Doubt(Citation):
    """序号只用于本次初判。"""
    left: int = Field(ge=1)
    right: int = Field(ge=1)


class Recheck(Doubt):
    """需创作者选择的问题不交给模型继续裁定。"""
    summary_index: int | None = Field(None, ge=1, le=2147483647, exclude_if=lambda v: v is None)
    creator_choice: bool = Field(False, exclude_if=lambda value: not value)


class Comparison(Doubt):
    """同异依据。"""
    basis: Literal['明示同一', '独有连续动作', '明确不同', '同时独立行动',
                   '共有制服', '同名', '相同职业', '共用物件', '依据不足', '误认', '镜像', '分身', '不同时间']
    condition: str | None = Field(None, min_length=1)


class Withdrawal(Citation):
    """仅可指向本轮获准核对的旧自动身份。"""
    previous: int = Field(ge=1)


class Roster(BaseModel):
    """一次通读的候选清单。"""
    model_config = ConfigDict(extra='forbid')
    identities: list[Candidate]
    withdrawn: list[Withdrawal] = []
    recheck: list[Recheck] = []
    comparisons: list[Comparison] = []
    empty: list[Citation] = []
    questions: list[Citation] = []


def locate(text, spans, row):
    """单元内逐字还原绝对坐标，重复引文不能猜位置。"""
    left, right = spans[row.unit - 1]
    start = text.find(row.excerpt, left, right)
    occurrence = row.occurrence if isinstance(row, Alias) else None
    if occurrence:
        for _ in range(1, occurrence):
            if start < 0:
                break
            start = text.find(row.excerpt, start + 1, right)
    if start < 0 or (not occurrence and text.find(row.excerpt, start + 1, right) >= 0):
        raise ValueError('引文不能唯一定位')
    return dict(row.model_dump(), start=start, end=start + len(row.excerpt))


def readable(inputs):
    """只屏蔽人工排除的身份用途和明确纯文档。重叠的有效其他用途保留。"""
    from app.services.chapters.analysis import effective_understanding

    valid = effective_understanding(inputs)['classifications']
    mask = bytearray(len(inputs.raw_text))
    for item in valid:
        if (item['category'] == '文档信息' and not item.get('keep') and not item.get('question')
                and not automatic_classification(item)):
            mask[item['start']:item['end']] = bytes([1]) * len(item['excerpt'])
    for item in valid:
        if item['category'] != '文档信息' or item.get('keep'):
            mask[item['start']:item['end']] = bytes(len(item['excerpt']))
    for item in valid:
        if '故事身份' in item.get('exclude', []) and not automatic_classification(item):
            mask[item['start']:item['end']] = bytes([1]) * len(item['excerpt'])
    ranges = [[match.start(), match.end()] for start, end in inputs.authorized
              for match in re.compile(b'\x00+').finditer(mask, start, end)]
    masked = restrict(inputs.model_copy(update=dict(authorized=ranges)))
    if not masked.raw_text.strip():
        raise DirectingOutputError('没有获准用于身份分析的原文')
    masked.identities = [row for row in effective_understanding(masked)['identities'] if covered(row, ranges)]
    masked.prior = inputs.prior
    return masked


def verify_roster(inputs, spans, roster):
    """撤回必须逐项举证，且不能在未决、重复或仍保留同一判断时撤回。"""
    prior = previous_rows(inputs)
    withdrawn = {}
    if roster.withdrawn and (roster.questions or roster.recheck):
        raise ValueError('存在未决问题时不能撤回')
    for cite in roster.withdrawn:
        row = prior[cite.previous - 1]
        if (row['source'] != 'automatic' or row['id'] in withdrawn
                or inputs.decisions or row.get('roles')
                or any(m['start'] < row['end'] and row['start'] < m['end'] for m in inputs.identities)):
            raise ValueError('不能撤回待核对或已有人工决定的身份')
        withdrawn[row['id']] = dict(locate(inputs.raw_text, spans, cite), id=row['id'], name=row['name'])
    kept = [row for row in prior if row['id'] not in withdrawn]
    reading = _verify_remaining(inputs, spans, roster, kept)
    if withdrawn:
        if (not reading['complete'] or reading['questions']
                or any(all(item[k] == old[k] for k in ('start', 'end', 'name'))
                       for old in prior if old['id'] in withdrawn for item in reading['identities'])):
            raise ValueError('撤回与核对结果冲突')
        reading['withdrawn'] = list(withdrawn.values())
    return reading


def _verify_remaining(inputs, spans, roster, prior):
    """空清单逐单元说明，人工指定的必要身份不可用空结论覆盖。"""
    questions = [locate(inputs.raw_text, spans, row) for row in roster.questions]
    if roster.comparisons and not roster.identities:
        raise ValueError('同异判断缺少身份')
    if not roster.identities:
        if prior or inputs.identities:
            raise ValueError('缺少必要身份')
        if questions and not roster.empty:
            return dict(identities=[], complete=False, questions=questions)
        if sorted(row.unit for row in roster.empty) != list(range(1, len(spans) + 1)):
            raise ValueError('缺少必要身份或无对象依据')
        return dict(identities=[], complete=not questions, questions=questions,
                    empty=[locate(inputs.raw_text, spans, row) for row in roster.empty])
    if roster.empty:
        raise ValueError('身份与空清单不能同时提交')
    rows = []
    for row in roster.identities:
        if (set(row.attributes) & {'aliases', 'display_name'}
                or validate(dict(row.attributes, display_name=row.name)).errors):
            raise ValueError('身份属性不符')
        if any(alias.excerpt in PRONOUNS or not all(alias.conditions.values()) for alias in row.aliases):
            raise ValueError("称谓不能是代词，适用条件不能留空")
        item = locate(inputs.raw_text, spans, row)
        item['evidence'] = [locate(inputs.raw_text, spans, cite) for cite in row.evidence]
        item['aliases'] = [locate(inputs.raw_text, spans, alias) for alias in row.aliases]
        item['roles'] = [dict(locate(inputs.raw_text, spans, role), id=str(uuid4()), source='automatic')
                         for role in row.roles]
        item['role_questions'] = [locate(inputs.raw_text, spans, cite) for cite in row.role_questions]
        # 孤立代词即使被起了描述性名称，也只能留下原文疑问。
        if all(cite.excerpt.strip('。！？!?，,、.「」“” ') in PRONOUNS for cite in [row, *row.evidence]):
            questions.append(dict(unit=row.unit, excerpt=row.excerpt, start=item['start'], end=item['end'],
                                  reason='仅有代词，缺少独立辨识依据'))
            continue
        rows.append(dict(item, id=str(uuid4()), source='automatic'))
    pending = []
    comparisons = [locate(inputs.raw_text, spans, link) for link in roster.comparisons]
    if comparisons:
        if len(rows) != len(roster.identities):
            raise ValueError('同异判断引用未成立的身份')
        rows, pending = resolve_groups(rows, comparisons, inputs.identities, prior)
        questions.extend(pending)
    # 仅复用同一出处、同一名称的唯一标识。缺失旧判断不能自动删档。
    for previous in prior:
        matches = [row for row in rows if all(row[k] == previous[k] for k in ('start', 'end', 'name'))]
        if len(matches) != 1:
            raise ValueError('已有身份遗漏或对应有歧义')
        matches[0]['id'] = previous['id']
        for old in previous.get('roles', []):
            if old.get('needs_review'):
                continue
            roles = [role for role in matches[0]['roles']
                     if all(role[k] == old[k] for k in ('start', 'end', 'name'))]
            if len(roles) != 1:
                raise ValueError('已有角色遗漏或对应有歧义')
            roles[0]['id'] = old['id']
    for item in rows:
        roles = item['roles']
        if len({(r['name'], r['start'], r['end']) for r in roles}) != len(roles):
            raise ValueError('角色重复')
        if any(not trait or trait not in r['excerpt'] for r in roles for trait in r['traits']):
            raise ValueError('阶段特征缺少出处')
    for manual in inputs.identities:
        if not any(row['start'] <= manual['start'] and row['end'] >= manual['end'] for row in rows):
            raise ValueError('作者指定的身份尚未核对')
    return dict(identities=rows, complete=bool(rows) and not pending,
                questions=questions, **({'comparisons': comparisons} if comparisons else {}))


def compact_explanations(explanations):
    """只合并除编号以外完全相同的解释，保留限定与所有来源。"""
    notes = {}
    for row in explanations:
        key = json.dumps({k: v for k, v in row.items() if k != 'id'}, sort_keys=True)
        if key in notes:
            notes[key].setdefault('also_from', []).append(row.get('id'))
        else:
            notes[key] = dict(row)
    return list(notes.values())


def read_identities(llm, inputs):
    """复用共享图和 Worker 计量，不开放事件写入及默认工具。"""
    inputs = readable(inputs)
    spans = [(max(a, left), min(b, right)) for a, b in source_units(inputs.raw_text).values()
             for left, right in inputs.authorized if a < right and b > left
             and inputs.raw_text[max(a, left):min(b, right)].strip()]
    units = [dict(unit=i, text=inputs.raw_text[a:b]) for i, (a, b) in enumerate(spans, 1)]
    payload = dict(identities=inputs.identities, explanations=compact_explanations(inputs.explanations),
                   decisions=inputs.decisions, suggestion=inputs.suggestion,
                   project_lookup_allowed=bool(inputs.clue_project or inputs.batch_questions))
    if inputs.batch_questions:
        payload['review_questions'] = inputs.batch_questions
        payload['suggestion'] = '只核对所选问题，当前依据仅作项目线索。按名补查限于本批已确认材料。'
    if previous := previous_rows(inputs):
        payload['previous'] = [{key: row[key] for key in ('name', 'start', 'end', 'excerpt')} for row in previous]
        for old, item in zip(previous, payload['previous'], strict=True):
            confirmed = [dict(kind=row['kind'], value=row.get('value', row.get('name')), excerpt=row['excerpt'])
                         for row in inputs.prior.get('confirmations', []) if row['owner'] == old['id']
                         and not row.get('needs_review') and covered(row, inputs.authorized)
                         and row['kind'] in ('identity', 'type', 'alias', 'basis', 'name')]
            if confirmed:
                item['confirmed'] = confirmed
    clues = IdentityClues(llm, inputs, spans)
    system, schemas, ask = reading_agent(llm, inputs, 'identity-reading', clues)
    try:
        reading = read_batches(llm.budget, system, schemas, ask, inputs, spans, units, payload)
    except DirectingOutputError:
        raise
    except (ValidationError, ValueError, IndexError) as error:
        raise DirectingOutputError('身份初判未完成，请检查类型、成立依据及原文出处') from error
    # 未授权或无法定位的旧摘录只留作回查，不参与模型输入、候选分组或本次撤回。
    visible = {row['id'] for row in previous_rows(inputs)}
    for row in inputs.prior.get('identity_reading', []):
        if row['id'] not in visible:
            reading['identities'].append(dict(row, needs_review=True))
            reading['complete'] = False
            reading['questions'].append(dict(unit=row['unit'], excerpt=row['excerpt'], start=row['start'],
                                             end=row['end'], needs_review=True, reason='旧出处已变化或超出授权，请重新核对'))
    reading.setdefault('corrections', [])
    reading.setdefault('rounds_used', rounds_used(llm.budget))
    reading.setdefault('end_reason', 'pending' if reading['questions'] else 'resolved')
    if clues.checks:
        # 最后一轮返回后也可能失去资格。事务提交仍单独锁定依据并核对。
        if not clues.current():
            raise DirectingOutputError('身份查证依据已变化，请核对后再继续')
        reading['project_checks'] = clues.checks
    state = dict(identity_reading=previous, confirmations=inputs.prior.get('confirmations', []))
    return AnalysisResult(classifications=[], identity_reading=protect_fields(state, reading))


class Group(BaseModel):
    """全局裁定必须逐项解释各段候选的归属。"""
    model_config = ConfigDict(extra='forbid', strict=True, str_strip_whitespace=True)
    members: list[int]
    primary: int
    reason: str = Field(min_length=1)


class Review(BaseModel):
    """禁止漏项、重复认领和引用组外身份。"""
    model_config = ConfigDict(extra='forbid')
    groups: list[Group]
    comparisons: list[Comparison] = []


def message(data):
    return HumanMessage(content=json.dumps(data, ensure_ascii=False, separators=(',', ':')))


def batch_prompt(system):
    """分段只开放原文工具，估算与实发都不携带本轮不可用的项目查证说明。"""
    before, _, rest = system.content.partition('## 项目查证')
    _, output, after = rest.partition('## 身份输出')
    # 全章分组协议只在候选齐备后发送，避免挤占本段原文窗口。
    after = ''.join(line for line in after.splitlines(keepends=True) if not line.startswith('收到 candidates'))
    return SystemMessage(content=before + output + after) if output else system


def read_batches(budget, system, schemas, ask, inputs, spans, units, payload):
    """按实发消息估算，留出身份输出和必要的全局核验；不携带先前对话。"""
    candidates, empty, questions = [], [], []
    comparisons = []
    budget.source_spans = spans
    if not spans:
        raise DirectingOutputError("没有可供身份阅读的单元")
    if inputs.batch_questions and (saved := (budget.analysis or {}).get('batch_correction')):
        return reconsider(budget, ask, inputs, spans, payload, Roster.model_validate(saved['roster']), saved)
    cursor = 0
    # 仅同依据重试或接管能取得已验证清单，仍需通过首尾核对后才能采用。
    if saved := (budget.analysis or {}).get('identity_batch'):
        cursor = saved['cursor']
        prior = Roster.model_validate(saved['roster'])
        candidates, empty, questions, comparisons = prior.identities, prior.empty, prior.questions, prior.comparisons
        budget.verified_batch = (spans[cursor - 1][1], AnalysisResult.model_validate(budget.analysis['verified']))
    while cursor < len(units):
        view = budget.report()
        remaining = {key: min(view[k]['remaining'][key] for k in ('task', 'operation'))
                     for key in ('input', 'output', 'requests')}
        envelope = dict(payload, units=[], batch=True, project_lookup_allowed=False)
        def fitting_end(definitions):
            """按本次实际开放的工具估算单元上界。"""
            prompt = batch_prompt(system) if len(definitions) == 1 else system
            cost = sum(len(str(m).encode()) for m in (budget.model_system_message(prompt), message(envelope), definitions))
            capacity = min(budget.input_cap, remaining['input']) - cost
            size = 0
            stop = cursor
            for unit in units[cursor:]:
                size += len(message(unit).content.encode()) + 1
                # 每个单元可能提供独立身份，人工指定的对象也需预留输出。
                output = max(stop - cursor + 1, len(inputs.identities)) * 160
                if (size > capacity or output > min(budget.output_cap, remaining['output'])
                        or budget.context_window and cost + size + output > budget.context_window):
                    break
                stop += 1
            return stop

        if cursor == 0 and fitting_end(schemas) == len(units):
            return reconsider(budget, ask, inputs, spans, payload, Roster.model_validate_json(ask(dict(payload, units=units))))
        # 分段初判只查原文，待全章候选齐备后再开放项目查证。
        stop = fitting_end(schemas[:1])
        if stop == cursor or (not budget.recovering and remaining['requests'] < 2):
            raise DirectingOutputError('容量不足，身份分段阅读或首尾核对未完成')
        roster = Roster.model_validate_json(ask(dict(envelope, units=units[cursor:stop])))
        if roster.recheck or roster.withdrawn:
            raise ValueError("分段初判不能单独修正")
        citations = [*roster.identities, *roster.comparisons, *roster.empty, *roster.questions,
                     *(r for row in roster.identities for r in (*row.evidence, *row.aliases, *row.roles, *row.role_questions))]
        if any(not cursor < row.unit <= stop for row in citations):
            raise ValueError('跨段引用')
        local = inputs.model_copy(update=dict(identities=[], prior={}))
        if roster.comparisons or roster.identities or (roster.questions and not roster.empty):
            verify_roster(local, spans, roster)
        elif sorted(row.unit for row in roster.empty) != list(range(cursor + 1, stop + 1)):
            raise ValueError('缺少分段空清单依据')
        for link in roster.comparisons:
            comparisons.append(link.model_copy(update=dict(left=link.left + len(candidates),
                                                           right=link.right + len(candidates))))
        candidates.extend(roster.identities)
        empty.extend(roster.empty)
        questions.extend(roster.questions)
        cursor = stop
        # 下次外发时连同额度持久化，下次外发前崩溃仍可从上一回包重新核验。
        progress = dict(complete=False, candidates=[locate(inputs.raw_text, spans, r) for r in candidates],
                        empty=[locate(inputs.raw_text, spans, r) for r in empty],
                        questions=[locate(inputs.raw_text, spans, r) for r in questions])
        verified = AnalysisResult(classifications=[], identity_reading=progress)
        budget.verified_batch = (spans[stop - 1][1], verified)
        roster = Roster(identities=candidates, comparisons=comparisons, empty=empty, questions=questions)
        budget.analysis = dict(identity_batch=dict(cursor=cursor, roster=roster.model_dump(mode='json')),
                               verified=verified.model_dump(mode='json'), unprocessed=spans[cursor:])
        budget.responses.clear()

    data = dict(payload, candidates=[r.model_dump(exclude_defaults=True) for r in candidates],
                empty=[r.model_dump() for r in empty], questions=[r.model_dump() for r in questions])
    if comparisons:
        data['comparisons'] = [link.model_dump(exclude_defaults=True) for link in comparisons]
    review = Review.model_validate_json(ask(data))
    if (sorted(i for group in review.groups for i in group.members) != list(range(1, len(candidates) + 1))
            or any(group.primary not in group.members for group in review.groups)):
        raise ValueError('遗漏或重复裁定')
    comparisons.extend(review.comparisons)
    if comparisons:
        # 分段的原有反证不得被全局分组覆盖。只按逐对核验通过的依据统一。
        order = [i for group in review.groups for i in [group.primary, *(n for n in group.members if n != group.primary)]]
        index = {n: i for i, n in enumerate(order, 1)}
        links = [link.model_copy(update=dict(left=index.get(link.left, 0), right=index.get(link.right, 0)))
                 for link in comparisons]
        return verify_roster(inputs, spans, Roster(identities=[candidates[i-1] for i in order],
                                                   questions=questions, comparisons=links))
    if any(len(group.members) > 2 or (len(group.members) > 1 and inputs.identities) for group in review.groups):
        raise ValueError('整组或涉及人工身份的合并需要逐对核对')
    chosen = []
    for group in review.groups:
        members = [candidates[i - 1] for i in group.members]
        # 同名或共享称谓只能提出候选，统一须走逐对依据校验。
        names = set()
        for row in members:
            terms = {row.name, *(alias.excerpt for alias in row.aliases)}
            if names & terms:
                raise DirectingOutputError(f'跨段同名缺少逐对依据，请核对候选 {group.members}')
            names.update(terms)
        evidence = [cite for row in members for cite in row.evidence]
        evidence.extend(Citation(unit=row.unit, excerpt=row.excerpt, reason=row.reason)
                        for row in members if row is not candidates[group.primary - 1])
        chosen.append(candidates[group.primary - 1].model_copy(update=dict(
            reason=group.reason, evidence=evidence, roles=[r for row in members for r in row.roles],
            role_questions=[q for row in members for q in row.role_questions],
            aliases=[a for row in members for a in row.aliases])))
    return verify_roster(inputs, spans, Roster(identities=chosen, questions=questions, empty=[] if chosen else empty))


class Correction(BaseModel):
    """修正只允许递交同异依据，不能替换身份清单。"""
    model_config = ConfigDict(extra='forbid')
    comparisons: list[Comparison]
    recheck: list[Recheck] = []


def owners(roster, reading):
    """按实际归入的主身份核对移动，不采信模型自报的影响。"""
    links = [link.model_dump() for link, saved in zip(roster.comparisons, reading.get('comparisons', []))
             if saved['status'] == '统一']
    return {i: group[0] for group in connected_groups(len(roster.identities), links) for i in group}


def locate_issues(inputs, spans, roster):
    issues = []
    for issue in roster.recheck:
        if issue.left == issue.right or max(issue.left, issue.right) > len(roster.identities):
            raise ValueError('疑问指向无效')
        issues.append(locate(inputs.raw_text, spans, issue))
    return issues


def pair(row):
    return frozenset((row['left'], row['right']))


def new_comparisons(inputs, spans, roster, reply):
    """同一对身份重读同一出处不产生独立证据。不同判断保留原判并停止。"""
    origins = {}
    additions = []
    cycles = set()
    for link in roster.comparisons:
        row = locate(inputs.raw_text, spans, link)
        origins[pair(row), row['start'], row['end']] = link.basis
    for link in reply.comparisons:
        row = locate(inputs.raw_text, spans, link)
        key = pair(row), row['start'], row['end']
        if key not in origins:
            additions.append(link)
            origins[key] = link.basis
        elif origins[key] != link.basis:
            cycles.add(pair(row))
    return additions, cycles


def split_issues(inputs, spans, roster, reading, issues):
    """逐对识别已排除和合并的疑问，人工决定及创作取舍独立暂停。"""
    groups = owners(roster, reading)
    different = {frozenset((link.left, link.right)) for link in roster.comparisons
                 if link.basis in ('明确不同', '同时独立行动')}
    protected = set()
    anchors = [*inputs.identities, *(row for row in inputs.prior.get('confirmations', [])
                                     if row['kind'] == 'identity' and not row.get('needs_review'))]
    if anchors:
        for index, candidate in enumerate(roster.identities, 1):
            row = locate(inputs.raw_text, spans, candidate)
            if any(row['start'] <= item['start'] and row['end'] >= item['end'] for item in anchors):
                protected.add(index)
    pending = {}
    resolved = {}
    for q in issues:
        key = pair(q)
        if key & protected:
            q['stop_reason'] = 'manual_conflict'
        elif q.get('creator_choice'):
            q['stop_reason'] = 'creator_choice'
        elif groups[q['left']] == groups[q['right']] or key in different:
            resolved.setdefault(key, q)
            continue
        if key not in pending or q.get('stop_reason'):
            pending[key] = q
    return list(resolved.values()), list(pending.values())


def apply_correction(inputs, spans, roster, reading, issues, reply, held):
    """关联的多个判断共同核验。原有反证始终参与整组复查。"""
    affected = {issue[key] for issue in issues for key in ('left', 'right')}
    for link in (*reply.comparisons, *reply.recheck):
        if not affected.intersection((link.left, link.right)):
            raise ValueError('不能重判无关身份')
    additions, cycles = new_comparisons(inputs, spans, roster, reply)
    updated = roster.model_copy(update=dict(comparisons=roster.comparisons + additions,
                                            recheck=reply.recheck))
    result = verify_roster(inputs, spans, updated)
    before, after = owners(roster, reading), owners(updated, result)
    if any(after[q['left']] == after[q['right']] and before[q['left']] != before[q['right']]
           for q in held):
        raise ValueError('不能通过其他身份绕过已停止的疑问')
    moves = [dict(unit=row.unit, excerpt=row.excerpt, previous=before[i], current=after[i],
                  start=location['start'], end=location['end'])
             for i, row in enumerate(roster.identities, 1) if after[i] != before[i]
             for location in [locate(inputs.raw_text, spans, row)]]
    evidence = result.get('comparisons', [])[len(roster.comparisons):]
    resolved, remaining = split_issues(inputs, spans, updated, result, issues + locate_issues(inputs, spans, updated))
    changed = {frozenset((link.left, link.right)) for link in additions if link.basis != '依据不足'}
    # 只有实际拆并才向同组传播，排除另一位候选不延长当前问题的尝试。
    moved_groups = {owner for move in moves for owner in (move['previous'], move['current'])}
    for q in remaining:
        if pair(q) in cycles:
            q.setdefault('stop_reason', 'cycle')
        elif pair(q) not in changed and not any(after[i] in moved_groups for i in pair(q)):
            q.setdefault('stop_reason', 'no_progress')
    changes = dict(resolved=resolved, moves=moves, evidence=evidence, remaining=remaining,
                   conflicts=[row for row in result['questions'] if row not in reading['questions']])
    return updated, result, changes


def rounds_used(budget):
    """操作已结算轮次包含同一任务的扣减，不能重复相加。"""
    return max(budget.usage.get('identity_rounds', 0), budget.operation_used.get('identity_rounds', 0))


def can_recheck(view, issues):
    """指定摘要查证需要一次选择工具和一次接收证据后修正。"""
    inquiry = any(q.get('summary_index') for q in issues)
    needs = dict(requests=2 if inquiry else 1, tools=int(inquiry), corrections=int(bool(issues)))
    return all(view[scope]['remaining'][key] >= amount for scope in ('task', 'operation')
               for key, amount in needs.items())


def verify_inquiry(issues, reply, visible, raw_text):
    """仅接受当前轮工具实际送达的新增摘要。不能通过第三人绕过必要查证。"""
    for issue in issues:
        index = issue.get('summary_index')
        if not index:
            continue
        notes = [row['summary'] for row in visible if row.get('index') == index and row.get('status') == '完整'
                 and issue['excerpt'] in row.get('summary', '') and row['summary'] not in raw_text]
        if not any({link.left, link.right} == pair(issue) and any(note in link.reason for note in notes)
                   for link in reply.comparisons):
            raise ValueError('未核实必要摘要出处')


class StaleClue(ValueError):
    """本轮查证依据在服务端返回前已变化。"""


def reconsider(budget, ask, inputs, spans, payload, roster, saved=None):
    """按初判序号集中处理未决归属，每轮可在同一 Agent 调用中使用工具。"""
    reading = verify_roster(inputs, spans, roster)
    _, issues = split_issues(inputs, spans, roster, reading, locate_issues(inputs, spans, roster))
    history = []
    held = []
    if saved:
        history, held, issues = saved['history'], saved['held'], saved['issues']
    while issues:
        held.extend(q for q in issues if q.get('stop_reason'))
        issues = [q for q in issues if not q.get('stop_reason')]
        if not issues:
            reason = held[0]['stop_reason']
            break
        if not budget.recovering and rounds_used(budget) >= 2:
            reason = 'round_limit'
            break
        view = budget.report()
        if not budget.recovering and not can_recheck(view, issues):
            reason = 'budget_limit'
            break
        # 回溯中断只能报告已核验的初判和剩余疑问，不写成已采用的整章结论。
        progress = dict(reading, complete=False, questions=reading['questions'] + held + issues,
                        corrections=history, rounds_used=rounds_used(budget))
        budget.verified_batch = (spans[-1][1], AnalysisResult(classifications=[], identity_reading=progress))
        if inputs.batch_questions:
            # 只保存已核验的初判及未决范围。下一轮中断或关联重试不再重发整章。
            budget.analysis = dict(batch_correction=dict(roster=roster.model_dump(mode='json'),
                                   issues=issues, held=held, history=history))
            if not budget.recovering:
                budget.responses.clear()
        # 每轮独立对话，沿用初判已授权的人工依据，候选序号仍以本次初判为准。
        data = dict(payload, manual_identities=payload['identities'], correction=issues,
                    identities=[r.model_dump(exclude_defaults=True) for r in roster.identities],
                    comparisons=[r.model_dump(exclude_defaults=True) for r in roster.comparisons])
        try:
            reply = ask(data)
            roster, reading, changes = apply_correction(inputs, spans, roster, reading, issues, reply, held)
        except DirectingOutputError:
            raise
        except StaleClue:
            reason = 'stale_evidence'
            break
        except (ValueError, IndexError):
            reason = 'invalid_correction'
            break
        history.append(changes)
        issues = changes['remaining']
    else:
        reason = held[0]['stop_reason'] if held else ('pending' if reading['questions'] else 'resolved')
    issues = held + issues
    if issues:
        reading['complete'] = False
        reading['questions'].extend(issues)
    return dict(reading, rounds_used=rounds_used(budget), end_reason=reason, corrections=history)


def reading_agent(llm, inputs, method, clues=None, submissions=None, *, ownership_review=False, instructions_suffix=""):
    """共用受控查证和计量。只有全文身份阶段可携带项目查证工具。"""
    evidence = Evidence(inputs)
    watch = Exploration() if method in ('chapter-outline', 'script-batch') or ownership_review else None

    @tool(args_schema=SearchArgs)
    def search_source(query: str = '', reference: str = '', offset: int = 0) -> dict:
        """按 query 查授权原文或按 reference 回读。"""
        if llm.budget.source_agent:
            result = llm.search(evidence, query, reference, offset)
        else:
            llm.tool()
            result = evidence.query(query, reference, offset)
        if method == 'chapter-outline' and (matches := result.get('matches')):
            # 仅命中本章原句时附上有效的全章解释与本处解释。
            notes = [note for note in inputs.explanations if note.get('start') is None or any(
                note['start'] < row['end'] and row['start'] < note['end'] for row in matches)]
            if notes:
                return dict(result, explanations=compact_explanations(notes))
        return result

    skill = skill_catalog(Path(__file__).with_name('skills'))[method]
    instructions = skill.instructions() + instructions_suffix
    if method == 'identity-reading' and previous_rows(inputs):
        instructions += '\n' + 'previous 是旧自动判断，仅供核对。confirmed 是人工确认，冲突时保留原值并报告疑问。重读全文及结尾，不沿用旧归属。通读后核实旧判断不成立才可在 withdrawn 列 previous（旧清单序号从 1 起）、unit、excerpt、reason。分批、遗漏、未定或人工决定不可撤回。'
    system = SystemMessage(content=instructions)
    tools = [search_source, clues.as_tool()] if clues else [search_source]
    if submissions:
        tools.append(submissions.as_tool(llm))
    schemas = [convert_to_openai_tool(item) for item in tools]

    # 继承身份依据只用于外发前复核，不开放新的项目查证工具。
    dependencies = clues
    if checks := inputs.prior.get('project_checks'):
        dependencies = IdentityClues(llm, inputs, [])
        dependencies.checks = checks
    active = schemas
    correcting = False
    required = 0

    @wrap_model_call
    def decide(request, _handler):
        if clues:
            clues.observe(request.messages)
        if dependencies and not dependencies.current():
            raise DirectingOutputError('身份查证依据已变化，请核对后再继续')
        if watch:
            # 同轮并行查询只判断一次。定位成功仍需模型判断，不能据此认定已完成。
            results = []
            for row in reversed(request.messages):
                if not isinstance(row, ToolMessage):
                    break
                results.append(json.loads(row.content))
            if results and not any(result.get('matches') for result in results):
                if watch.observe([(method,)], 'search_source', results[0]):
                    raise DirectingOutputError('补查无进展，请核对原文依据后再继续')
        prompt = batch_prompt(system) if clues and len(active) == 1 else system
        if method == 'story-facts' and llm.budget.source_agent:
            protect = submissions.plan_collection(llm.budget) if submissions else False
            if not llm.budget.recovering:
                kind = 'review' if ownership_review else 'target' if len(request.messages) > 1 else 'independent'
                llm.plan_facts(request.messages[-1], kind, protect)
        correction = submissions and submissions.correcting
        if submissions and method == 'story-facts':
            # 同一诊断只在第一次处理时计量，补查送达后仍属本轮。
            submissions.correcting = None
        # 剧情事实收集和独立复核都按实发内容核对新增原文，重定位不能算首次送达。
        response = llm.invoke([prompt, *request.messages], tools=active,
                              evidence=evidence if watch or method == 'story-facts' else None,
                              structure=correction == 'structure',
                              semantic=correction in (True, 'semantic')
                              or (method == 'script-batch' and correcting and len(request.messages) == 1),
                              identity_round=method != 'script-batch' and correcting and len(request.messages) == 1)
        if len(response.tool_calls) > 1 and any(c['name'] in ('submit_references', 'submit_facts') for c in response.tool_calls):
            raise DirectingOutputError('候选需按顺序递交')
        expected = 'tool_calls' if response.tool_calls else 'stop'
        if (response.response_metadata.get('finish_reason', expected) != expected or response.invalid_tool_calls
                or any(call['name'] not in {item['function']['name'] for item in active} for call in response.tool_calls)):
            raise DirectingOutputError('原文分析输出截断或工具调用无效')
        if clues and response.tool_calls and (len(active) == 1 or (llm.budget.analysis or {}).get('identity_batch')):
            check_segment_lookup(llm.budget, required)
        if watch and response.tool_calls and not llm.budget.recovering:
            # 只读补查不能直接交付。余量不足以接收结果时，避免扣减无用工具。
            budget = llm.budget.report()
            if any(not budget[layer]['remaining'][key] for layer in ('task', 'operation')
                   for key in ('requests', 'input', 'output', 'seconds')):
                raise DirectingOutputError('剩余额度不足以接收补查结果，尚未完成判断，请核对后再继续')
        return ModelResponse(result=[response])

    agent = build_chat_agent(llm.model, tools=tools, middleware=[decide], system_prompt=system.content)

    def ask(data):
        nonlocal active, correcting, required
        required = 0
        if data.get("batch") and clues:
            required = 1 + int(data['units'][-1]['unit'] < len(llm.budget.source_spans))
        correcting = "correction" in data or (method == 'script-batch' and 'feedback' in data)
        active = schemas[:1] if data.get("batch") else schemas
        before = len(clues.checks) if clues else 0
        result = agent.invoke({'messages': [message(data)]})['messages'][-1].text
        if correcting and clues:
            # 本轮新增资料在请求途中改变，退回本轮前已核验的身份，保留未解问题。
            if not clues.current():
                del clues.checks[before:]
                raise StaleClue
            reply = Correction.model_validate_json(result)
            verify_inquiry(data['correction'], reply, clues.visible, inputs.raw_text)
            return reply
        return result

    return system, schemas, ask
