"""按本次提供的事件序号回填原始依据，模型无权提交或修改事实。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, ValidationError

from app.core.contracts.source_analysis import AnalysisResult
from app.services.chapters.fact_coverage import source_units
from app.services.chapters.fact_references import fact_source
from app.services.chapters.identity_reading import reading_agent
from app.services.chapters.reference_reading import reading_identities
from app.services.directing.errors import DirectingOutputError


class Assessment(BaseModel):
    """逐处说明为什么未决项不会影响本次概述。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int = Field(ge=0)
    impact: Literal['次要', '有意留白', '明确匿名', '无新增', '关键缺失']
    reason: str = Field(pattern=r'\S')


class Overview(BaseModel):
    """一句概述必须引用至少一个有效事件。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    assessments: list[Assessment] = []
    summary: str = Field(pattern=r'\S')
    events: list[PositiveInt] = Field(min_length=1)


def outline_questions(inputs, events):
    """核对正文未获事件覆盖的位置，以及与已知事件出现在同句的待辨项。"""
    questions = []
    for unit in source_units(inputs):
        start = unit['start']
        end = start + len(unit['excerpt'])
        waits = [row for row in inputs.prior.get('fact_waits', [])
                 if row['start'] < end and row['end'] > start and fact_source(inputs, row)]
        if waits or not any(row['start'] < end and row['end'] > start for row in events):
            questions.append(dict(unit, waits=waits))
    return questions


def read_outline(llm, inputs):
    """共用分析预算和本章查证工具，仅在有有效事实时发起概括。"""
    events = [row for row in inputs.prior['events'] if fact_source(inputs, row) and row.get('is_fact') and not row.get('needs_review')
              and inputs.raw_text[row['start']:row['end']] == row['excerpt']]
    identities = reading_identities(inputs)
    if not events or not identities:
        raise DirectingOutputError('请先核对本章身份与剧情事实')
    _, _, ask = reading_agent(llm, inputs, 'chapter-outline')
    questions = outline_questions(inputs, events)
    reply = ask(dict(questions=questions, identities=identities, events=events, suggestion=inputs.suggestion))
    try:
        overview = Overview.model_validate_json(reply)
        cited = [events[index - 1] for index in dict.fromkeys(overview.events)]
    except (ValidationError, IndexError) as error:
        raise DirectingOutputError('请核对概述与所引事件') from error
    decisions = {item.start: item for item in overview.assessments}
    for unit in questions:
        item = decisions.get(unit['start'])
        if not item or item.impact == '关键缺失' or (unit['waits'] and item.impact == '无新增'):
            raise DirectingOutputError(f"请先核对「{unit['excerpt'][:80]}」的剧情事实与所指")
    if len(decisions) != len(overview.assessments) or len(decisions) != len(questions):
        raise DirectingOutputError('请逐处核对影响大纲的前提')
    return AnalysisResult(classifications=[], outline=dict(summary=overview.summary.strip(), events=cited))
