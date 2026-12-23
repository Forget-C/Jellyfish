"""确认具体字段与处理反证均绑定本章实际预览，不改变其他位置。"""
from copy import deepcopy
from hashlib import sha256
import json

from fastapi import HTTPException


def digest(value):
    return sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def field_options(person, confirmed, valid):
    """类型、名称、称谓条件和依据可独立选择，保存各自的最小快照。"""
    if person.get('source') != 'automatic':
        return []
    fields = []

    def add(kind, row, value):
        option = dict(kind=kind, owner=person['id'], start=row['start'], end=row['end'],
                      excerpt=row['excerpt'], value=value)
        prior = next((r for r in confirmed if all(r.get(k) == v for k, v in option.items())), None)
        fields.append(dict(option, key=prior['key'] if prior else digest(option), confirmed=bool(prior)))

    add('name', person, person['name'])
    if kind := person['attributes'].get('kind'):
        add('type', person, kind)
    add('basis', person, dict(reason=person['reason'], evidence=person.get('evidence', [])))
    for alias in person.get('aliases', []):
        if valid(alias):
            add('alias', alias, alias['conditions'])
    return fields


def protect_fields(state, reading):
    """仅替换新候选中与有效人工决定冲突的字段，并留下候选和出处供复查。"""
    people = {row['id']: row for row in state['identity_reading']}
    decisions = [row for row in state.get('confirmations', []) if not row.get('needs_review')]
    if not decisions:
        return reading
    result = deepcopy(reading)
    for person in result['identities']:
        old = people.get(person['id'])
        if not old or old.get('needs_review'):
            continue
        for row in decisions:
            if row['owner'] != person['id']:
                continue
            kind = row['kind']
            if kind == 'type':
                candidate = person['attributes'].get('kind')
                if candidate != row['value']:
                    # 拒绝把群体、场所等专用属性拼到已确认的另一类型上。
                    person['attributes'] = old['attributes']
            elif kind == 'alias':
                def matching(alias, row=row):
                    return (alias['start'], alias['end']) == (row['start'], row['end'])
                prior = next((a for a in old['aliases'] if matching(a) and not a.get('needs_review')), None)
                if not prior:
                    continue
                candidate = next((a['conditions'] for a in person['aliases'] if matching(a)), None)
                if candidate != row['value']:
                    person['aliases'] = [a for a in person['aliases'] if not matching(a)] + [prior]
            elif kind == 'basis':
                candidate = dict(reason=person['reason'], evidence=person['evidence'])
                person.update(row['value'])
            else:
                continue
            if candidate != row['value']:
                result.setdefault('field_conflicts', []).append(dict(key=row['key'], candidate=candidate))
                result['complete'] = False
                result['end_reason'] = 'manual_conflict'
    return result


def review_options(state, text):
    """已过期位置只供回查，不允许本次处理。"""
    people = {r['id']: r for r in [*state.get('identities', []),
                                    *state.get('identity_reading', {}).get('identities', [])]}
    rows = []
    for mention in state.get('source_mentions', []):
        question = mention.get('question')
        if not question or question['kind'] != '新反证':
            continue
        for candidate in mention['candidates']:
            person = people.get(candidate['target'])
            sources = [mention, candidate['evidence'], *question['counterevidence']]
            if not person or person.get('needs_review') or any(
                    row.get('needs_review') or text[row['start']:row['end']] != row['excerpt'] for row in sources):
                continue
            rows.append(dict(key=digest([mention, candidate, person]), name=person['name'],
                             aliases=person.get('aliases', []), mention=mention, candidate=candidate))
    return rows


def review_question(state, options, decision):
    """仅解释或纠正有明确理由时可结束该处疑问，不能据此认定其他候选。"""
    choice = next((row for row in options if row['key'] == decision['key']), None)
    if not choice:
        raise HTTPException(422, '反证依据已变化，请重新核对')
    resolved = decision['action'] in ('纠正', '补充解释')
    if resolved and not decision.get('explanation'):
        raise HTTPException(422, '请说明判断依据')
    mention = choice['mention']
    # 同一处提及仅有一个人工决定，重复选择或同时处理相互竞争的候选须退回核对。
    if not any(row is mention for row in state['source_mentions']):
        raise HTTPException(422, '同一处提及只能提交一个反证决定')
    # 纠正只排除此处候选，不把其余候选自动升为确定。
    review = dict(decision, target=choice['candidate']['target'], paused=not resolved,
                  excluded=decision['action'] == '纠正')
    state['source_mentions'] = [dict(row, review=review) if row is mention else row
                                for row in state['source_mentions']]
