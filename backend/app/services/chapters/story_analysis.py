"""剧情事实只使用已经成立的本章身份和当前逐处所指。"""
import json

from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.source_analysis import AnalysisResult, LocatedEvent
from app.models.task import Task
from app.services.chapters.analysis_scope import covered
from app.services.chapters.identity_reading import reading_agent
from app.services.chapters.independent_relations import read_relations
from app.services.chapters.reference_reading import previous_references, reading_identities
from app.services.chapters.fact_references import (
    check_reference, declared_wait, fact_chapter, merge_waits, resolved_waits, wait_for,
)
from app.services.directing.errors import DirectingOutputError


def fact_basis(data):
    """已有事实参与迟到核对，不能被另一批结果覆盖。"""
    return dict(previous_references(data), fact_waits=data.get('fact_waits', []),
                events=data.get('events', []), relations=data.get('relations', []))


class Participant(BaseModel):
    """提供方只提交身份和本次出现位置，姓名从有效身份回填。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    identity_id: str
    role: str = Field(pattern=r'\S')
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')


def _participant(chapter, item, span, waits):
    candidate = Participant.model_validate(item)
    row = dict(candidate.model_dump(), end=candidate.start + len(candidate.excerpt))
    if not covered(row, [span]) or chapter['raw_text'][row['start']:row['end']] != row['excerpt']:
        raise ValueError('参与者出处不符')
    identities = chapter['source_identities']
    use, targets = check_reference(chapter, row, '行动')
    if len(targets) != 1:
        source = dict(start=span[0], end=span[1], excerpt=chapter['raw_text'][slice(*span)])
        wait = wait_for(source, '行动', use)
        if wait not in waits:
            waits.append(wait)
        return None
    if targets != {candidate.identity_id}:
        raise ValueError('所指尚未确定或不匹配')
    person = next(p for p in identities if p['id'] == candidate.identity_id)
    return dict(row, name=row['excerpt'] if use.concealed else person['name'])


def _event(inputs, item, waits):
    if not isinstance(item, dict) or set(item) - {
            'action', 'start', 'excerpt', 'nature', 'story_time', 'layer', 'audience', 'participants', 'restriction'}:
        raise ValueError('行动字段不符')
    start, excerpt = item['start'], item['excerpt']
    if not isinstance(start, int) or isinstance(start, bool) or start < 0 or not isinstance(excerpt, str) or not excerpt.strip():
        raise ValueError('行动出处不符')
    end = start + len(excerpt)
    if (inputs.raw_text[start:end] != excerpt or item['action'] not in excerpt
            or not any(row['start'] <= start and end <= row['end'] and not row.get('question')
                       and row['category'] == '剧情正文' for row in inputs.classifications)):
        raise ValueError('行动分类或原文不符')
    chapter = fact_chapter(inputs)
    participants = [_participant(chapter, row, (start, end), waits) for row in item['participants']]
    if not participants:
        raise ValueError('未提供行动参与者')
    if None in participants:
        return None
    return LocatedEvent.model_validate(dict(item, participants=participants, end=end,
        is_fact=item['nature'] == '实际发生' and item['layer'] == '现实'))


def read_facts(llm, inputs):
    """与上游共用查证工具、预算和停止规则，不启动身份重读。"""
    inputs.identities = reading_identities(inputs)
    _, _, ask = reading_agent(llm, inputs, 'story-facts')
    reply = ask(dict(raw_text=inputs.raw_text, classifications=inputs.classifications,
                     identities=inputs.identities, references=inputs.prior.get('references', []),
                     source_mentions=inputs.prior.get('source_mentions', []), explanations=inputs.explanations,
                     resolved_waits=list(resolved_waits(inputs)), suggestion=inputs.suggestion))
    try:
        body = json.loads(reply)
        if not isinstance(body, dict) or set(body) - {'events', 'relations', 'waits'}:
            raise ValueError('返回格式错误')
        waits = []
        events = [event for item in body.get('events', []) if (event := _event(inputs, item, waits))]
        for item in body.get('waits', []):
            wait = declared_wait(inputs, item)
            if wait not in waits:
                waits.append(wait)
        relations = read_relations(body, inputs)
        if not events and not relations and not waits:
            raise ValueError('未提供剧情事实')
        return AnalysisResult(classifications=[], events=events, relations=relations, fact_waits=waits)
    except (KeyError, TypeError, ValueError) as error:
        raise DirectingOutputError('请核对剧情事实的分类、出处和逐处所指') from error


def merge_facts(current, result):
    """仅追加本次独立判断，遗漏不撤回，重复提交不重复写入。"""
    result['adopted_events'] = []
    merge_waits(current, result)
    for key in ('events', 'relations'):
        items = list(current.get(key, []))
        for row in result.get(key, []):
            if row not in items:
                items.append(row)
                if key == 'events':
                    result['adopted_events'].append([row['start'], row['end']])
        if items:
            current[key] = items


async def deliver_draft_facts(db, task, inputs, result):
    """同稿接续已核实的实际成果，保留其对应的任务归属。"""
    kept = dict(inputs.get('prior', {}))
    if previous_id := task.input_snapshot.get('agent_request', {}).get('previous_task_id'):
        previous = await db.get(Task, previous_id)
        kept = dict(previous.result)
        for key in ('identity_reading', 'classification_progress', 'reference_progress', 'mention_issues',
                    'source_mentions', 'references', 'mentions', 'features'):
            if key in kept:
                result[key] = kept[key]
    else:
        result['references'] = kept.get('references', [])
        result['source_mentions'] = kept.get('source_mentions', [])
    merge_facts(kept, result)
    result['classifications'] = inputs['classifications']
    result['events'] = kept.get('events', [])
    if 'fact_waits' in kept:
        result['fact_waits'] = kept['fact_waits']
    result['relations'] = kept.get('relations', [])
