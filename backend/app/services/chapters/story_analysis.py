"""剧情事实只使用已经成立的本章身份和当前逐处所指。"""
import json

from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.source_analysis import AnalysisResult, LocatedEvent
from app.models.task import Task
from app.services.chapters.analysis_scope import covered
from app.services.chapters.identity_reading import reading_agent
from app.services.chapters.independent_relations import read_relations
from app.services.chapters.reference_reading import previous_references, reading_identities
from app.services.chapters.reference_use import reference_use
from app.services.directing.errors import DirectingOutputError


def fact_basis(data):
    """已有事实参与迟到核对，不能被另一批结果覆盖。"""
    return dict(previous_references(data), events=data.get('events', []), relations=data.get('relations', []))


class Participant(BaseModel):
    """提供方只提交身份和本次出现位置，姓名从有效身份回填。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    identity_id: str
    role: str = Field(pattern=r'\S')
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')


def _participant(chapter, item, span):
    candidate = Participant.model_validate(item)
    row = dict(candidate.model_dump(), end=candidate.start + len(candidate.excerpt))
    if not covered(row, [span]) or chapter['raw_text'][row['start']:row['end']] != row['excerpt']:
        raise ValueError('参与者出处不符')
    identities = chapter['source_identities']
    use = reference_use(chapter, row, '唯一主体')
    if use.status == '未处理':
        targets = {person['id'] for person in identities for anchor in [person, *person.get('aliases', [])]
                   if (anchor['start'], anchor['end']) == (row['start'], row['end'])}
    else:
        targets = set(use.targets)
    if targets != {candidate.identity_id}:
        raise ValueError('所指尚未确定或不匹配')
    person = next(p for p in identities if p['id'] == candidate.identity_id)
    return dict(row, name=person['name'])


def _event(inputs, item):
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
    chapter = dict(raw_text=inputs.raw_text, understanding={k: inputs.prior.get(k, []) for k in ('references', 'source_mentions')}, source_identities=inputs.identities)
    participants = [_participant(chapter, row, (start, end)) for row in item['participants']]
    if not participants:
        raise ValueError('未提供行动参与者')
    return LocatedEvent.model_validate(dict(item, participants=participants, end=end,
        is_fact=item['nature'] == '实际发生' and item['layer'] == '现实'))


def read_facts(llm, inputs):
    """与上游共用查证工具、预算和停止规则，不启动身份重读。"""
    inputs.identities = reading_identities(inputs)
    _, _, ask = reading_agent(llm, inputs, 'story-facts')
    reply = ask(dict(raw_text=inputs.raw_text, classifications=inputs.classifications,
                     identities=inputs.identities, references=inputs.prior.get('references', []),
                     source_mentions=inputs.prior.get('source_mentions', []), explanations=inputs.explanations,
                     fact_target=inputs.fact_target.model_dump() if inputs.fact_target else None,
                     suggestion=inputs.suggestion))
    try:
        body = json.loads(reply)
        if not isinstance(body, dict) or set(body) - {'events', 'relations'}:
            raise ValueError('返回格式错误')
        events = [_event(inputs, item) for item in body.get('events', [])]
        relations = read_relations(body, inputs)
        if not events and not relations:
            raise ValueError('未提供剧情事实')
        target = inputs.fact_target
        if target and target.identity_id:
            if (any(target.identity_id not in {p.get('identity_id') for p in event.model_dump()['participants']}
                    for event in events)
                    or any(target.identity_id not in (row['source'], row['target']) for row in relations)):
                raise ValueError('超出对象范围')
        if target and target.span:
            spans = [(target.span.start, target.span.end)]
            if any(not covered(row, spans) for row in [*(event.model_dump() for event in events), *relations]):
                raise ValueError('超出事实目标')
        return AnalysisResult(classifications=[], events=events, relations=relations, fact_target=target)
    except (KeyError, TypeError, ValueError) as error:
        raise DirectingOutputError('请核对剧情事实的分类、出处和逐处所指') from error


def merge_facts(current, result):
    """仅追加本次独立判断，遗漏不撤回，重复提交不重复写入。"""
    result['adopted_events'] = []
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
    result['relations'] = kept.get('relations', [])
