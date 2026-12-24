"""按本次提供的事件序号回填原始依据，模型无权提交或修改事实。"""
from pydantic import BaseModel, ConfigDict, Field, PositiveInt, ValidationError

from app.core.contracts.source_analysis import AnalysisResult
from app.services.chapters.identity_reading import reading_agent
from app.services.chapters.reference_reading import reading_identities
from app.services.directing.errors import DirectingOutputError


class Overview(BaseModel):
    """一句概述必须引用至少一个有效事件。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    summary: str = Field(pattern=r'\S')
    events: list[PositiveInt] = Field(min_length=1)


def read_outline(llm, inputs):
    """共用分析预算和本章查证工具，仅在有有效事实时发起概括。"""
    events = [row for row in inputs.prior['events'] if row.get('is_fact') and not row.get('needs_review')
              and inputs.raw_text[row['start']:row['end']] == row['excerpt']]
    identities = reading_identities(inputs)
    if not events or not identities:
        raise DirectingOutputError('请先核对本章身份与剧情事实')
    _, _, ask = reading_agent(llm, inputs, 'chapter-outline')
    reply = ask(dict(identities=identities, events=events, suggestion=inputs.suggestion))
    try:
        overview = Overview.model_validate_json(reply)
        cited = [events[index - 1] for index in dict.fromkeys(overview.events)]
    except (ValidationError, IndexError) as error:
        raise DirectingOutputError('请核对概述与所引事件') from error
    return AnalysisResult(classifications=[], outline=dict(summary=overview.summary.strip(), events=cited))
