"""按本次提供的事实序号回填原始依据，模型无权提交或修改事实。"""
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, TypeAdapter

from app.core.contracts.source_analysis import AnalysisResult
from app.services.chapters.candidate_json import parse_candidate
from app.services.chapters.event_causes import cause_source
from app.services.chapters.fact_coverage import source_units
from app.services.chapters.fact_references import fact_source, lost_participant, pending_judgment, relation_sources
from app.services.chapters.identity_reading import reading_agent
from app.services.chapters.reference_reading import reading_identities
from app.services.directing.errors import DirectingOutputError


class Assessment(BaseModel):
    """逐处说明为什么未决项不会影响本次概述。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int = Field(ge=0)
    impact: Literal['次要', '有意留白', '明确匿名', '无新增', '关键缺失']
    reason: str = Field(pattern=r'\S')


class Gap(BaseModel):
    """允许已被事件覆盖的原句单独报告关键依据缺口。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int = Field(ge=0)
    reason: str = Field(pattern=r'\S')


class Incomplete(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    gap: Gap


class View(BaseModel):
    """逐项反查人物视点、范围及事件联系所对应的成文片段。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    event: PositiveInt
    field: Literal['statement', 'reception', 'cognition', 'nature', 'layer', 'time_links', 'causes']
    value: str
    when: str
    wording: str = Field(pattern=r'\S')


def qualifications(event, used):
    """已核对人物视点时复用其时点。只有共同引用两端才要求说明联系。"""
    fields = [('statement', 'channel'), ('reception', 'channel'), ('cognition', 'stance')]
    if event['nature'] != '实际发生' or (
            event['story_time'] != '待定' and not any(event.get(field) for field, _ in fields)):
        yield 'nature', event['nature']
    if event['layer'] != '现实':
        yield 'layer', event['layer']
    for field, key in fields:
        if record := event.get(field):
            yield field, record[key]
    for link in event.get('time_links', []):
        if occurrence(link) in used:
            yield 'time_links', link['relation']
    for link in event.get('causes', []):
        sources = set(map(occurrence, link['sources']))
        if used & sources:
            if not sources <= used:
                raise DirectingOutputError('请核对同一次结果的共同条件')
            yield 'causes', link['meaning']


def occurrence(row):
    return row['start'], row['excerpt'], row['action']


def supported_causes(row, events, valid):
    """按综合核对的同次发生和共同条件规则筛选，保留独立事件与上游原判。"""
    if not row.get('causes'):
        return row
    links = []
    for link in row['causes']:
        sources = set(map(occurrence, link['sources']))
        if not valid(link, cause=True) or not sources.issubset(map(occurrence, events)):
            continue
        others = (other for other in events if other is not row and other['layer'] == row['layer']
                  and other['nature'] == '实际发生' and occurrence(other) not in sources
                  and link['start'] <= other['start'] and other['end'] <= link['end'])
        if not any(other['action'] == row['action'] or link['meaning'] in ('cause', 'joint') for other in others):
            links.append(link)
    return dict(row, causes=links)


class Wording(BaseModel):
    """同一人物另句行动或关系的等义表述，只能引用本段已有依据。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    field: Literal['events', 'relations']
    index: PositiveInt
    wording: str = Field(pattern=r'\S')


class Citations(BaseModel):
    """序号只在本次任务中有效，交付时解析成原始事实。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    events: list[PositiveInt] = []
    relations: list[PositiveInt] = []
    views: list[View] = []
    support: list[Wording] = []

    def check_viewpoints(self, cited, relations, text):
        """仅追问另句提及认知者、听者却没有对应片段的情况，不推断句意。"""
        names = {p['name'] for event in cited.values() for p in event.get('participants', [])
                 for field, role in (('cognition', '认知者'), ('reception', '听者'))
                 if event.get(field) and role in (p['role'], *p.get('additional_roles', []))}
        anchors = [view.wording for view in self.views]
        ordinary = {index: row for index, row in cited.items()
                    if not any(row.get(k) for k in ('cognition', 'reception', 'statement'))}
        for entry in self.support:
            available = ordinary if entry.field == 'events' else self.relations
            if entry.index not in available or entry.wording not in text:
                raise DirectingOutputError('请核对另句所引的剧情事实与成文片段')
            anchors.append(entry.wording)
        if not names:
            return
        anchors.extend(row['action'] for row in ordinary.values())
        anchors.extend(relations[i - 1]['excerpt'] for i in self.relations)
        for sentence in re.findall(r'[^。！？\n]+[。！？]?', text):
            if any(name in sentence for name in names) and not any(word in sentence for word in anchors):
                raise DirectingOutputError('请核对大纲中人物另句行动或知情变化的依据')

    def resolve(self, events, relations, text):
        if not self.events and not self.relations:
            raise DirectingOutputError('请为概述及各项补充剧情事实依据')
        cited = {index: events[index - 1] for index in self.events}
        used = set(map(occurrence, cited.values()))
        result = dict(events=list(cited.values()))
        expected = {(index, field, value, event['story_time'])
                    for index, event in cited.items() for field, value in qualifications(event, used)}
        actual = {(v.event, v.field, v.value, v.when) for v in self.views if v.wording in text}
        if expected != actual or len(actual) != len(self.views):
            raise DirectingOutputError('请核对大纲中人物认知、时段、叙述层次和因果限定')
        self.check_viewpoints(cited, relations, text)
        if self.relations:
            result['relations'] = [relations[index - 1] for index in dict.fromkeys(self.relations)]
        return result


class OutlineItem(Citations):
    """剧情补充只接受本次事实序号，不接受任务状态或任意附件。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    kind: Literal['关键行动', '剧情推进', '重要变化', '新信息', '未决线索']
    text: str = Field(pattern=r'\S')


class Overview(Citations):
    """一句概述必须引用至少一个有效事实。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    items: list[OutlineItem] = []
    assessments: list[Assessment] = []
    summary: str = Field(pattern=r'\S')


def outline_facts(inputs):
    """接单与执行均排除待复核或合读证据失效的关系。"""
    def valid(row, *, cause=False):
        return (not row.get('needs_review') and not row.get('pending_review')
                and not row.get('reference_issue') and not row.get('support_issue')
                and (cause_source(inputs, row) if cause else fact_source(inputs, row))
                and inputs.raw_text[row['start']:row['end']] == row['excerpt'])

    events = [row for row in inputs.prior.get('events', []) if valid(row)
              and row.get('nature', '待定') != '待定' and row.get('layer', '待定') != '待定'
              and not lost_participant(row) and not pending_judgment(row)]
    relations = [row for row in inputs.prior.get('relations', []) if all(map(valid, relation_sources(row)))]
    return [supported_causes(row, events, valid) for row in events], relations


def outline_questions(inputs, events, relations):
    """核对正文未获事实覆盖的位置，以及与已知事件出现在同句的待辨项。"""
    sources = [*events, *(span for row in relations for span in relation_sources(row))]
    questions = []
    for unit in source_units(inputs):
        start = unit['start']
        end = start + len(unit['excerpt'])
        waits = [row for row in inputs.prior.get('fact_waits', [])
                 if row['start'] < end and row['end'] > start and fact_source(inputs, row)]
        if waits or not any(row['start'] < end and row['end'] > start for row in sources):
            questions.append(dict(unit, waits=waits))
    return questions


def outline_context(inputs, identities):
    """同章已核实指代和反证只约束表述，不成为新的事实引用。"""
    def valid(row):
        return (not row.get('needs_review') and fact_source(inputs, row)
                and inputs.raw_text[row['start']:row['end']] == row['excerpt'])

    def feature_valid(row):
        # 特征坐标标记提及，excerpt 则是附带阶段与例外的整段原文。
        start = row['passage_start']
        end = start + len(row['excerpt'])
        return (start <= row['start'] < row['end'] <= end
                and inputs.raw_text[row['start']:row['end']] == row['quote']
                and valid(dict(row, start=start, end=end)))

    ids = {row['id'] for row in identities}
    references = [{k: v for k, v in row.items() if k != 'withdrawn_evidence'}
                  for row in inputs.prior.get('references', [])
                  if row['certainty'] == '已确定' and set(row['targets']) <= ids
                  and valid(row) and all(map(valid, row.get('evidence', [])))]
    return dict(references=references,
                counterevidence=list(filter(valid, inputs.prior.get('counterevidence', []))),
                features=[row for row in inputs.prior.get('features', [])
                          if row['purpose'] != '制作' and feature_valid(row)])


class ItemUpdate(BaseModel):
    """只补线索时不要求重写或重复引用概述。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    items: list[OutlineItem]
    assessments: list[Assessment] = []


def update_scope(previous):
    items = [dict(position=i, kind=row['kind']) for i, row in enumerate(previous.get('items', []), 1)
             if row.get('needs_review')]
    if items or previous.get('needs_review'):
        return dict(update=dict(summary=bool(previous.get('needs_review')), items=items))
    return {}


def group_proposals(outline):
    """新旧稿共同引用同一处事件或关系时，连通的变动范围必须一起核对。"""
    rows = [outline, *outline.get('items', [])]
    groups = []
    for index, row in enumerate(rows):
        if not (proposal := row.get('proposal')):
            continue
        sources = {(item['start'], item['excerpt']) for side in (row, proposal)
                   for key in ('events', 'relations') for item in side.get(key, [])}
        members = [index]
        for previous, positions in groups.copy():
            if previous & sources:
                groups.remove((previous, positions))
                sources.update(previous)
                members.extend(positions)
        groups.append((sources, members))
    for _, positions in groups:
        for index in positions:
            rows[index]['proposal_group'] = sorted(positions)


def _without_proposal(row):
    return {key: value for key, value in row.items() if key not in ('proposal', 'proposal_group')}


def _matches(row, candidate):
    """多项更新须由相同类型及完整事实唯一定位，不能依赖返回顺序。"""
    return (row['kind'] == candidate['kind'] and all(
        len(row.get(key, [])) == len(candidate.get(key, []))
        and all(item in candidate.get(key, []) for item in row.get(key, []))
        for key in ('events', 'relations')))


def preserve_wording(previous, replacements, scope):
    """只有明确限定的单项补写可以改变依据。无法配对时交付完整对照稿。"""
    items = [_without_proposal(row) for row in previous.get('items', [])]
    if not previous:
        return replacements
    base = _without_proposal(previous)
    if items:
        base['items'] = items
    candidates = replacements.pop('items', [])
    summary = not scope or scope['update']['summary']
    indices = ([target['position'] - 1 for target in scope['update']['items']]
               if scope else list(range(len(items))))
    if scope and indices and not candidates:
        raise DirectingOutputError('请逐项核对本次更新的大纲范围')
    pairs = {}
    for index in indices:
        matches = [j for j, candidate in enumerate(candidates) if _matches(items[index], candidate)]
        if scope and len(indices) == len(candidates) == 1 and items[index]['kind'] == candidates[0]['kind']:
            matches = [0]
        if len(matches) == 1:
            pairs[index] = matches[0]
    if len(indices) != len(candidates) or len(set(pairs.values())) != len(indices):
        # 保留范围外条目及原顺序，不把候选强行绑到旧位置。
        preserved = [row for i, row in enumerate(items) if i not in indices]
        candidate = replacements if summary else {k: v for k, v in base.items() if k != 'items'}
        return dict(base, proposal=dict(candidate, items=[*preserved, *candidates]), proposal_group=[0])
    result = dict(base, proposal=replacements) if summary else base
    for index, j in pairs.items():
        items[index] = dict(items[index], proposal=candidates[j])
    group_proposals(result)
    return result


def check_updated_reception(previous, events, cited):
    """旧概述涉及误认时，同一人的接收与相关认知须共同引用。"""
    def subjects(event, role):
        return {p['identity_id'] for p in event.get('participants', []) if p.get('identity_id')
                and role in (p['role'], *p.get('additional_roles', []))}

    mistaken = {}
    for old in previous.get('events', []):
        cognition = old.get('cognition') or {}
        if cognition.get('stance') != '误认':
            continue
        people = subjects(old, '认知者')
        # 只沿原误认的内容和被谈论对象核对，不能因听者相同强制收录另一件事。
        topics = {p['excerpt'] for p in old['participants'] if p.get('identity_id') not in people
                  and p['excerpt'] in cognition['excerpt']}
        for person in people:
            mistaken.setdefault((person, old['layer']), set()).update(topics or {cognition['excerpt']})
    if not mistaken:
        return
    heard = [(event, subjects(event, '听者')) for event in events if event.get('reception')]
    for event in events:
        if not event.get('cognition'):
            continue
        content = event['cognition']['excerpt']
        people = {person for person in subjects(event, '认知者')
                  if any(topic in content for topic in mistaken.get((person, event['layer']), ()))}
        for reception, listeners in heard:
            if people & listeners and related_reception(reception, event, events):
                if reception not in cited or event not in cited:
                    raise DirectingOutputError(f"请核对概述中「{event['excerpt'][:80]}」的接收与认知变化")


def related_reception(heard, belief, events):
    """跨句只沿用相同的内容引文，或由接收引文指向陈述动作、陈述内容对应认知的链路。"""
    if (heard['start'], heard['excerpt']) == (belief['start'], belief['excerpt']):
        return True
    if heard['start'] > belief['start'] or heard['layer'] != belief['layer']:
        return False
    received = heard['reception']['excerpt']
    content = belief['cognition']['excerpt']
    return received == content or any(
        row.get('statement') and row['layer'] == heard['layer'] and row['start'] <= heard['start']
        and row['action'] in received and row['statement']['excerpt'] == content
        for row in events)


def read_outline(llm, inputs):
    """共用分析预算和本章查证工具，仅在有有效事实时发起概括。"""
    events, relations = outline_facts(inputs)
    identities = reading_identities(inputs)
    if not (events or relations) or not identities:
        raise DirectingOutputError('请先核对本章身份与剧情事实')
    prior = dict(inputs.prior)
    previous = prior.pop('outline_basis', [{}])[0]
    scope = update_scope(previous)
    # 不向模型或查证工具提供上版大纲正文。
    _, _, ask = reading_agent(llm, inputs.model_copy(update=dict(prior=prior)), 'chapter-outline')
    questions = outline_questions(inputs, events, relations)
    # 主句仍有效时，已撤回的旁白不能继续作为模型的输入。
    visible = [dict(row, accounts=[a for a in row['accounts'] if not a.get('needs_review')])
               if row.get('accounts') else row for row in events]
    from app.output_tracing import outline_inputs
    payload = dict(questions=questions, identities=identities, events=visible, relations=relations,
                   suggestion=inputs.suggestion, **scope, **outline_context(inputs, identities))
    outline_inputs(payload)
    reply = ask(payload)
    try:
        contract = ItemUpdate if scope and not scope['update']['summary'] else Overview
        overview = TypeAdapter(contract | Incomplete).validate_python(parse_candidate(reply))
        if isinstance(overview, Incomplete):
            gap = overview.gap
            source = next((row for row in [*events, *relations] if row['start'] == gap.start), None)
            if source is None:
                raise DirectingOutputError('请核对缺口的剧情事实依据')
            raise DirectingOutputError(f"请回到剧情事实核对「{source['excerpt'][:80]}」：{gap.reason[:160]}")
        outline = {}
        if isinstance(overview, Overview):
            outline = dict(summary=overview.summary.strip(), **overview.resolve(events, relations, overview.summary))
            if previous.get('needs_review'):
                check_updated_reception(previous, events, outline['events'])
        if overview.items:
            outline['items'] = [dict(kind=item.kind, text=item.text.strip(), **item.resolve(events, relations, item.text))
                                for item in overview.items]
    except DirectingOutputError:
        raise
    except (ValueError, IndexError) as error:
        raise DirectingOutputError('请核对概述与所引事实') from error
    decisions = {item.start: item for item in overview.assessments}
    for unit in questions:
        item = decisions.get(unit['start'])
        if not item or item.impact == '关键缺失' or (unit['waits'] and item.impact == '无新增'):
            raise DirectingOutputError(f"请先核对「{unit['excerpt'][:80]}」的剧情事实与所指")
    if len(decisions) != len(overview.assessments) or len(decisions) != len(questions):
        raise DirectingOutputError('请逐处核对影响大纲的前提')
    return AnalysisResult(classifications=[], outline=preserve_wording(previous, outline, scope))
