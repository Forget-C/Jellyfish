"""上游决定改变后按原文位置重核已有事实，不按姓名或列表序号继承经历。"""
from copy import deepcopy

from .fact_references import check_reference


def _chapter(state, text):
    return dict(raw_text=text, understanding=state,
                source_identities=[*state.get('identities', []),
                                   *state.get('identity_reading', {}).get('identities', [])])


def _origins(chapter):
    """保留调整前实际指向每一端的原词。未注解的同名词不作补充证明。"""
    for person in chapter['source_identities']:
        yield from (person, *person.get('aliases', []), *person.get('references', []))
    yield from chapter['understanding'].get('references', [])


def _relation_target(before, after, row, side):
    """有关联事件时每次实际端点必须一致，否则要求主引文内全部原出处指向同一身份。"""
    if links := row.get('event_links'):
        targets = set()
        for link in links:
            matches = [person for event in after['understanding'].get('events', [])
                       if not event.get('needs_review') and all(event[k] == link[k] for k in ('start', 'excerpt', 'action'))
                       for person in event['participants'] if person.get('start') == link[side + '_start']]
            if len(matches) != 1 or matches[0].get('needs_review'):
                return None
            targets.add(matches[0]['identity_id'])
    else:
        targets = set()
        for anchor in _origins(before):
            if (row['start'] <= anchor['start'] and anchor['end'] <= row['end']
                    and check_reference(before, anchor, '关系')[1] == {row[side]}):
                _, owners = check_reference(after, anchor, '关系')
                if len(owners) != 1:
                    return None
                targets.update(owners)
    return next(iter(targets)) if len(targets) == 1 else None


def migrate_facts(previous, state, text):
    """预览与保存使用相同判断。原始记录、未决判断和人工决定不能被就地改写。"""
    before, after = _chapter(previous, text), _chapter(state, text)
    people = {p['id']: p for p in after['source_identities']}
    for key in ('events', 'relations'):
        if state.get(key):
            state[key] = deepcopy(state[key])
    for event in state.get('events', []):
        if event.get('needs_review'):
            continue
        for person in event.get('participants', []):
            if 'start' not in person or person.get('needs_review'):
                continue
            use, targets = check_reference(after, person, '行动')
            if len(targets) != 1:
                person.update(needs_review=True, reference_issue='归属待核对')
                continue
            owner, = targets
            if person.get('role_id'):
                stage, _ = check_reference(after, person, '具体阶段')
                if use.concealed or not stage.role_id:
                    person.update(needs_review=True, reference_issue='阶段待核对')
                    continue
                person['role_id'] = stage.role_id
            person.update(identity_id=owner, name=person['excerpt'] if use.concealed else people[owner]['name'])
    for row in state.get('relations', []):
        if row.get('needs_review'):
            continue
        ends = {side: _relation_target(before, after, row, side) for side in ('source', 'target')}
        if all(ends[key] == row[key] for key in ends):
            continue
        if row.get('decision') or None in ends.values() or ends['source'] == ends['target']:
            row.update(needs_review=True, reference_issue='请核对原关系两端与人工决定')
        else:
            row.update(ends)
