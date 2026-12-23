"""全文身份初判。只向模型开放本次授权的原文查询。"""
import json
from pathlib import Path
import re
from typing import Literal
from uuid import uuid4

from langchain.agents.middleware import ModelResponse, wrap_model_call
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.core.contracts.source_analysis import AnalysisResult
from app.core.story_attributes import validate
from app.schemas.source_explanations import PRONOUNS
from app.services.chapters.analysis_scope import automatic_classification, covered, restrict
from app.services.chapters.identity_groups import resolve_groups
from app.services.chapters.source_agent import SearchArgs
from app.services.chapters.source_evidence import Evidence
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


class Candidate(Citation):
    """建立身份须有名称与共用类型。"""
    name: str = Field(min_length=1)
    attributes: dict
    evidence: list[Citation] = []
    aliases: list[Alias] = []


class Comparison(Citation):
    """序号只用于本次初判。"""
    left: int = Field(ge=1)
    right: int = Field(ge=1)
    basis: Literal['明示同一', '独有连续动作', '明确不同', '同时独立行动',
                   '共有制服', '同名', '相同职业', '共用物件', '依据不足', '误认', '镜像', '分身', '不同时间']
    condition: str | None = Field(None, min_length=1)


class Roster(BaseModel):
    """一次通读的候选清单。"""
    model_config = ConfigDict(extra='forbid')
    identities: list[Candidate]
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
    """空清单逐单元说明，人工指定的必要身份不可用空结论覆盖。"""
    prior = [row for row in inputs.prior.get('identity_reading', []) if not row.get('needs_review')
             and covered(row, inputs.authorized) and inputs.raw_text[row['start']:row['end']] == row['excerpt']]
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
    for manual in inputs.identities:
        if not any(row['start'] <= manual['start'] and row['end'] >= manual['end'] for row in rows):
            raise ValueError('作者指定的身份尚未核对')
    return dict(identities=rows, complete=bool(rows) and not pending,
                questions=questions, **({'comparisons': comparisons} if comparisons else {}))


def read_identities(llm, inputs):
    """复用共享图和 Worker 计量，不开放事件写入及默认工具。"""
    inputs = readable(inputs)
    spans = [(max(a, left), min(b, right)) for a, b in source_units(inputs.raw_text).values()
             for left, right in inputs.authorized if a < right and b > left
             and inputs.raw_text[max(a, left):min(b, right)].strip()]
    units = [dict(unit=i, text=inputs.raw_text[a:b]) for i, (a, b) in enumerate(spans, 1)]
    payload = dict(units=units, identities=inputs.identities, explanations=inputs.explanations,
                   decisions=inputs.decisions, suggestion=inputs.suggestion)
    evidence = Evidence(inputs)

    @tool(args_schema=SearchArgs)
    def search_source(query: str = '', reference: str = '', offset: int = 0) -> dict:
        """按 query 查授权原文或按 reference 回读。"""
        if llm.budget.source_agent:
            return llm.search(evidence, query, reference, offset)
        llm.tool()
        return evidence.query(query, reference, offset)

    skill = skill_catalog(Path(__file__).with_name('skills'))['identity-reading']
    system = SystemMessage(content=skill.instructions())
    schemas = [convert_to_openai_tool(search_source)]

    @wrap_model_call
    def decide(request, _handler):
        response = llm.invoke([system, *request.messages], tools=schemas)
        expected = 'tool_calls' if response.tool_calls else 'stop'
        if (response.response_metadata.get('finish_reason', expected) != expected or response.invalid_tool_calls
                or any(call['name'] != 'search_source' for call in response.tool_calls)):
            raise DirectingOutputError('身份分析输出截断或工具调用无效')
        return ModelResponse(result=[response])

    agent = build_chat_agent(llm.model, tools=[search_source], middleware=[decide], system_prompt=system.content)
    message = HumanMessage(content=json.dumps(payload, ensure_ascii=False))
    final = agent.invoke({'messages': [message]})['messages'][-1]
    try:
        roster = Roster.model_validate_json(final.text)
        reading = verify_roster(inputs, spans, roster)
    except (ValidationError, ValueError, IndexError) as error:
        raise DirectingOutputError('身份初判未完成，请检查类型、成立依据及原文出处') from error
    return AnalysisResult(classifications=[], identity_reading=reading)
