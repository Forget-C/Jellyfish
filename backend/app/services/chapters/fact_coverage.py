"""先读目标内的有效正文，再按出处核对交付。线索只提出问题，不产生事实。"""
import re
from typing import Literal

from .analysis_scope import covered
from .independent_relations import mistaken_ownership, review_ownership
from .fact_references import Anchor, check_reference, fact_chapter, fact_source


class NoAdditions(Anchor):
    """查证失败不能充当留白理由。"""
    reason: Literal['无新增', '有意留白']


def source_units(inputs):
    """对象专项不按整句追问其他对象。选段只取与有效分类的交集。"""
    target = inputs.fact_target
    if target and target.identity_id:
        return []
    left, right = (target.span.start, target.span.end) if target and target.span else (0, len(inputs.raw_text))
    units = []
    for row in inputs.classifications:
        if row['category'] != '剧情正文' or row.get('needs_review') or row.get('question'):
            continue
        start, end = max(left, row['start']), min(right, row['end'])
        if start >= end or not fact_source(inputs, dict(start=start, end=end), ('剧情正文',)):
            continue
        for match in re.finditer(r'[^。！？\n]+[。！？]?', inputs.raw_text[start:end]):
            if match.group().strip():
                units.append(dict(start=start + match.start(), excerpt=match.group()))
    return units


def delivery_questions(inputs, unit, events, relations):
    """只查有明确把字结构的交接。位置按每次动词及物件提及区分，绝不从「的」判定拥有。"""
    for match in re.finditer(r'[把将]([^，。！？；\n把将]+?)(交给|递给|转交给|送给)', unit['excerpt']):
        offset = unit['start']
        verb = offset + match.start(2)
        end = offset + match.end()
        actions = [e for e in events if e.start <= verb and e.end >= end and e.action in match.group(2)]
        if not actions:
            yield dict(start=verb, excerpt=match.group(2), need='交接行动')
            continue
        for part in re.finditer(r'[^、和与及]+', match.group(1)):
            phrase = part.group()
            owner, _, item = phrase.rpartition('的')
            item_end = offset + match.start(1) + part.end()
            if not item:
                continue
            start = item_end - len(item)
            people = [p for event in actions for p in event.participants
                      if p.start == start and p.end == item_end and '被递交物' in (p.role, *p.additional_roles)]
            if not people:
                yield dict(start=start, excerpt=item, need='被递交物')
            elif owner:
                begin = item_end - len(phrase)
                anchor = dict(start=begin, end=start - 1, excerpt=owner)
                _, subjects = check_reference(fact_chapter(inputs), anchor, '关系')
                if not any(r['code'] == 'owns' and r['start'] <= begin and r['end'] >= item_end and r['source'] in subjects
                           and r['target'] in {p.identity_id for p in people} for r in relations):
                    yield dict(start=begin, excerpt=phrase, need='归属限定')


def context_questions(unit, events, relations):
    """每种原文线索只向对应类型查证，不能由同句的其他行动或关系抵扣。"""
    for match in re.finditer(r'(?:且|与|以及|并且)[^，。！？；\n]+?(?:共同)?(?:导致|造成)', unit['excerpt']):
        start = unit['start'] + match.start()
        end = unit['start'] + match.end()
        if '可能' in match.group():
            if not any(cause.meaning == 'possible' and cause.start <= start and end < cause.end
                       for event in events for cause in event.causes):
                yield dict(start=start, excerpt=match.group(), need='核对可能性')
            continue
        if not any(cause.meaning == 'joint' and cause.start < start and end < cause.end
                   and any(ref.end <= start for ref in cause.sources)
                   and any(start < ref.start < ref.end <= end for ref in cause.sources)
                   for event in events for cause in event.causes):
            yield dict(start=start, excerpt=match.group(), need='共同条件')
    for match in re.finditer(r'(?:人称|绰号|外号)([^，。！？；、\n]+)', unit['excerpt']):
        start = unit['start'] + match.start()
        end = unit['start'] + match.end()
        if not any(feature.kind == '称谓' and feature.detail == match.group(1)
                   for event in events if event.start <= start and end <= event.end
                   for person in event.participants for feature in person.features):
            yield dict(start=start, excerpt=match.group(), need='角色称谓')
    for match in re.finditer(r'(可能)?(?:不再|摘下|脱下|卸下)', unit['excerpt']):
        start = unit['start'] + match.start()
        if not any((not match.group(1) or event.nature in ('假设', '待定'))
                   and state.change == 'ended' and state.start <= start and start + len(match.group()) <= state.end
                   for event in events for person in event.participants for state in person.states):
            yield dict(start=start, excerpt=match.group(), need='核对可能性' if match.group(1) else '状态结束')
    for match in re.finditer(r'(?:外聘|担任|出任|另任|任职于)[^，。！？；、兼\n]+', unit['excerpt']):
        start = unit['start'] + match.start()
        end = unit['start'] + match.end()
        if not any(r['code'] == 'employed' and r['start'] <= start and end <= r['end']
                   and (match.group().startswith('任职于') or
                        (position := r.get('qualifiers', {}).get('position')) and position in match.group())
                   for r in relations):
            yield dict(start=start, excerpt=match.group(), need='任职关系')


def fact_stage(inputs, units, events, relations, waits, empty, *, retained=()):
    """采用和查漏分开记录，定位到一件事不能消除同句其他疑点。"""
    if not isinstance(empty, list):
        raise ValueError('核实为空须逐句说明')
    positions = {(unit['start'], unit['excerpt']) for unit in units}
    checked = set()
    for row in empty:
        claim = NoAdditions.model_validate(row)
        if (claim.start, claim.excerpt) not in positions or claim.start in checked:
            raise ValueError('核实为空须引用目标原句并说明原因')
        checked.add(claim.start)
    questions = [dict(start=event['cognition']['start'], excerpt=event['cognition']['excerpt'], need='核实真实归属')
                 for event, _, _ in mistaken_ownership(e.model_dump() for e in events if e.cognition)]
    if questions:
        target = inputs.fact_target
        prior = [dict(row) for row in inputs.prior.get('relations', [])
                 if row.get('code') == 'owns' and not row.get('pending_review') and not row.get('needs_review')
                 and fact_source(inputs, row)
                 and (not target or not target.span or covered(row, [(target.span.start, target.span.end)]))
                 and (not target or not target.identity_id or target.identity_id in (row['source'], row['target']))]
        review_ownership(prior, [event.model_dump() for event in events if event.cognition])
        questions.extend(dict(start=row['start'], excerpt=row['excerpt'], need='核对已采用的归属')
                         for row in prior if row.get('conflicting_views'))
    for unit in units:
        start = unit['start']
        end = start + len(unit['excerpt'])
        missing = list(delivery_questions(inputs, unit, events, relations))
        missing.extend(context_questions(unit, events, relations))
        delivered = any(e.start < end and start < e.end for e in events) or any(
            r['start'] < end and start < r['end'] for r in [*relations, *waits])
        if start in checked and delivered:
            raise ValueError('同一句已有事实或待辨项')
        if not missing and not delivered and start not in checked and start not in retained:
            missing.append(dict(unit, need='核实有无新增'))
        questions.extend(missing)
    review = [i for i, row in enumerate(relations) if row.get('pending_review')]
    return dict(questions=questions, no_additions=empty, pending_review=review,
                complete=not questions and not waits and not review)
