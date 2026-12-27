"""S08 V1。结构化原稿直转后只检查业务投影，不调用模型或写入方案。"""
import json
import re
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.core.contracts.source_analysis import AnalysisInput
from app.schemas.structured_script import AdoptedScript
from app.schemas.studio.production_objects import ParticipantArrangement, SharedLook
from app.services.chapters.ownership_evidence import review_candidates
from app.services.chapters.fact_use import project_event
from app.services.chapters.plan_direction import direction_scope
from app.services.chapters.story_analysis import FactBatches
from app.services.chapters.production_objects import arranged, enumerate_objects, validate_looks
from app.services.structured_script.conversion import convert_script
from app.services.structured_script.recipients import validate_recipients


def test_absent_owner():
    script = handover('林渡把工程师的眼镜递给阿旧。', owner='工程师')
    scene, = script.scenes
    item, = scene.items
    keys = {p.name: p.id for p in scene.participants}
    objects = enumerate_objects(script)
    print(item.text, keys, [o.name for o in objects])
    assert script.conversion.events[0].fact['transfer'] == dict(ended='林渡', started='阿旧', item='眼镜')
    assert {o.name for o in objects} == {'林渡', '眼镜', '阿旧'}
    assert project_event(dict(events=[script.conversion.events[0].fact]), 0, 'knowledge', '工程师').status == '无匹配'
    assert item.participation[keys['工程师']].modes == ['mentioned']
    with pytest.raises(HTTPException) as denied:
        direction_scope(plan(script), keys['工程师'], profession='performance')
    assert denied.value.status_code == 422
    scope = direction_scope(plan(script), item.id, profession='blocking')
    assert keys['工程师'] not in scope.blocking['positions']
    assert keys['林渡'] in scope.blocking['positions']


def plan(script):
    return SimpleNamespace(manual_objects=[], arrangements={}, object_designs=[], shared_looks=[],
                           structured_script=script.model_dump(), shooting_order=[s.id for s in script.scenes],
                           direction={}, requirements={})


def span(text, phrase):
    start = text.index(phrase)
    return dict(start=start, end=start + len(phrase), excerpt=phrase)


def basis(text):
    names = ('工程师', '林渡', '眼镜', '阿旧', '江涛')
    refs = [dict(start=m.start(), end=m.end(), excerpt=m.group(), certainty='已确定', targets=[m.group()])
            for m in re.finditer('|'.join(names), text)]
    return AnalysisInput(
        raw_text=text, authorized=[[0, len(text)]], script_basis='v1',
        classifications=[dict(span(text, text), category='剧情正文')], decisions=[], explanations=[],
        identities=[dict(span(text, n), id=n, name=n, attributes=dict(kind='object' if n == '眼镜' else 'person'),
                         references=[r for r in refs if r['excerpt'] == n]) for n in names if n in text],
    )


def convert(text, events, relations=()):
    inputs = basis(text)
    inputs.prior.update(events=events, relations=list(relations))
    draft, waits, _, _ = convert_script(inputs, None, None)
    assert not waits
    return AdoptedScript(**draft, origin='converted', source_text=text)


def handover(line, owner, extra=''):
    text = '场1\n动作：' + line + extra
    roles = {'林渡': '递交者', '工程师': '仅关联', '眼镜': '被递交物', '阿旧': '接收方'}
    event = dict(start=text.index(line), excerpt=line, action='递给', nature='实际发生', story_time='待定',
                 audience='可见', layer='现实', outcome=dict(start=text.index('递给'), excerpt='递给阿旧'),
                 transfer=dict(giver=text.index('林渡'), item=text.index('眼镜'), recipient=text.index('阿旧')),
                 participants=[dict(start=text.index(n), excerpt=n, identity_id=n, role=r) for n, r in roles.items()])
    delivery, = FactBatches(basis(text)).submit(json.dumps(dict(events=[event]))).events
    # 故意给转换入口错配的上游关系，单验归属限定能否阻断本项。
    relations = [dict(span(text, line), source=owner, target='眼镜', code='owns', scope='现实')] if owner else []
    return convert(text, [delivery.model_dump()], relations)


@pytest.mark.parametrize('owner', ['林渡', None])
def test_wrong_or_absent_ownership_stops_only_dependent_work(owner):
    script = handover('林渡把工程师的眼镜递给阿旧。', owner, extra='\n场2\n动作：灯灭。')
    first, second = script.scenes
    gap, = script.conversion.fact_waits
    print(owner, gap)
    assert gap.targets == [first.items[0].id]
    assert gap.fact['excerpt'] == '工程师的眼镜'
    with pytest.raises(HTTPException) as paused:
        direction_scope(plan(script), first.items[0].id, profession='blocking')
    assert paused.value.status_code == 409
    assert direction_scope(plan(script), second.id).scenes[0]['items'][0]['text'] == '灯灭。'


@pytest.mark.parametrize('ending,expected', [('接住', '阿旧'), ('未接住', None)])
def test_transfer_requires_actual_receipt(ending, expected):
    script = receipt('林渡递出眼镜，阿旧' + ending + '。')
    row, = script.conversion.events
    item = script.scenes[0].items[0]
    print(item.text, row)
    assert row.targets == [item.id]
    assert row.fact.get('transfer') == (dict(ended='林渡', started=expected, item='眼镜') if expected else None)
    scope = direction_scope(plan(script), item.id, profession='blocking')
    assert scope.scenes[0]['items'][0]['text'] == item.text
    assert not script.conversion.relations


def receipt(line, extra='', relation=None):
    text = '场1\n动作：' + (relation[0] + '\n动作：' if relation else '') + line + extra
    start = text.index(line)
    relations = []
    if relation:
        quote, code = relation
        claim = dict(start=text.index(quote), excerpt=quote, code=code, scope='现实', source='林渡', target='眼镜')
        inputs = basis(text)
        result = FactBatches(inputs).submit(json.dumps(dict(relations=[claim])))
        if code == 'owns':
            assert not convert(text, [], result.relations).conversion.relations
            finding = dict(claim=claim, kind='客观归属', reason='明示拥有', counter=[])
            review_candidates(inputs, result, json.dumps(dict(findings=[finding])))
        relations = result.relations
    roles = {'林渡': '递交者', '眼镜': '被递交物', '阿旧': '接收方'}
    event = dict(start=text.index(line), excerpt=line, action='递出', nature='实际发生', layer='现实',
                 story_time='待定', audience='可见', outcome=dict(start=text.index('接住'), excerpt='接住'),
                 participants=[dict(start=text.index(n, start), excerpt=n, identity_id=n, role=r) for n, r in roles.items()],
                 transfer=dict(giver=text.index('林渡', start), item=text.index('眼镜', start), recipient=text.index('阿旧')))
    result = FactBatches(basis(text)).submit(json.dumps(dict(events=[event])))
    delivery, = result.events
    return convert(text, [delivery.model_dump()], relations)


@pytest.mark.parametrize('line,code', [('工程师委托林渡保管眼镜。', 'keeps'), ('林渡拥有眼镜。', 'owns')])
def test_only_independent_relation_supplies_owner(line, code):
    script = receipt('林渡递出眼镜，阿旧接住。', relation=(line, code))
    row, = script.conversion.relations
    evidence, action = script.scenes[0].items
    print(line, row, action.id)
    assert (row.fact['source'], row.fact['code'], row.fact['target']) == ('林渡', code, '眼镜')
    assert row.targets == [evidence.id]
    assert script.conversion.events[0].fact['transfer']['started'] == '阿旧'
    scope = direction_scope(plan(script), action.id, profession='blocking')
    assert line not in scope.model_dump_json()


@pytest.mark.parametrize('phrase,status,stance', [
    ('阿旧误认眼镜属于林渡', '待核对', '误认'),
    ('林渡说谎称眼镜属于林渡', '无匹配', None),
    ('林渡澄清眼镜属于工程师，阿旧未听清', '无匹配', None),
    ('林渡澄清眼镜属于工程师，只有观众听清', '无匹配', None),
    ('阿旧拒信眼镜属于工程师', '待核对', '拒信'),
    ('阿旧已知眼镜属于工程师', '可用', '已知'),
])
def test_flashback_keeps_earlier_knowledge(phrase, status, stance):
    script = flashback(phrase)
    now, past = script.scenes
    earlier = past.items[0]
    fact, = script.conversion.events
    assert fact.targets == [earlier.id]
    if '观众' in phrase:
        assert fact.fact['reception']['channel'] == '观众'
    if '说谎' in phrase:
        assert fact.fact['statement']['intent'] == '谎言'
    state = dict(events=[fact.fact])
    use = project_event(state, 0, 'knowledge', '阿旧')
    print(phrase, earlier.id, use)
    assert (use.status, use.stance) == (status, stance)
    assert project_event(state, 0, 'action').status == '可用'
    actor = next(p for p in past.participants if p.name == '阿旧')
    acting = direction_scope(plan(script), actor.id, profession='performance')
    sound = direction_scope(plan(script), earlier.id, profession='sound')
    for scope in (acting, sound):
        assert scope.scenes[0]['items'][0]['text'] == phrase + '。'
        assert now.items[0].text not in scope.model_dump_json()
    assert direction_scope(plan(script), now.id).scenes[0]['items'][0]['text'] == '次日阿旧获悉真相。'


def flashback(phrase):
    text = '场1 现实\n动作：次日阿旧获悉真相。\n场2 回忆\n动作：' + phrase + '。\n动作：阿旧望向窗外。'
    start = text.index(phrase)

    def quote(word):
        return dict(start=text.index(word, start), excerpt=word)

    action = phrase[2:4]
    content = phrase[phrase.index('眼镜'):].split('，')[0]
    event = dict(quote(phrase + '。'), action=action, layer='回忆', nature='实际发生',
                 audience='可见', story_time='待定')
    if phrase.startswith('阿旧'):
        event['cognition'] = dict(quote(content), basis=quote(action), stance=action, scope='当时')
        event['participants'] = [dict(quote('阿旧'), identity_id='阿旧', role='认知者')]
    else:
        event['participants'] = [dict(quote('林渡'), identity_id='林渡', role='原说话者')]
        event['statement'] = dict(quote(content), scope='当时', channel='对话', stance='肯定')
        if '说谎' in phrase:
            event['statement'].update(intent='谎言', intent_basis=quote('说谎'))
        if '观众' in phrase:
            event['reception'] = dict(quote(content), channel='观众', basis=quote('只有观众听清'))
    result = FactBatches(basis(text)).submit(json.dumps(dict(events=[event])))
    return convert(text, [row.model_dump() for row in result.events])


@pytest.mark.parametrize('mode', ['stale', 'pending', 'synced', 'text-only', 'person-only'])
def test_edit_requires_matching_holder_or_pending(mode):
    script = edited(mode)
    direct, independent, later = [s.items[0] for s in script.scenes]
    print(mode, direct.text, later.text, script.recipient_edits)
    assert script.conversion.events[0].fact['transfer']['started'] == '阿旧'
    if mode in ('stale', 'text-only', 'person-only'):
        with pytest.raises(HTTPException) as stale:
            validate_recipients(script.model_dump())
        assert stale.value.status_code == 422
        return
    validate_recipients(script.model_dump())
    assert script.recipient_edits[0].started == '江涛'
    current = plan(script)
    for item in (direct, independent):
        scope = direction_scope(current, item.id, profession='blocking')
        assert '阿旧' not in scope.model_dump_json()
        assert '江涛' in scope.model_dump_json()
    if mode == 'pending':
        with pytest.raises(HTTPException) as pending:
            direction_scope(current, later.id, profession='blocking')
        assert pending.value.status_code == 409
    else:
        scope = direction_scope(current, later.id, profession='blocking')
        assert scope.scenes[0]['items'][0]['text'] == '江涛拿着眼镜。'
        assert '阿旧' not in scope.model_dump_json()


def edited(mode):
    script = receipt('林渡递出眼镜，阿旧接住。', extra='\n场2\n动作：江涛开门。\n场3\n动作：阿旧拿着眼镜。')
    draft = script.model_dump()
    first, _, last = draft['scenes']
    source, target = first['items'][0], last['items'][0]
    edge = dict(span(script.source_text, target['text']), source=source['id'], target=target['id'],
                kind='持有', subject='眼镜')
    draft['conversion']['continuity'].append(edge)
    validate_recipients(draft)
    draft['recipient_edits'] = [dict(event_index=0, started='江涛', pending=[target['id']] if mode == 'pending' else [])]
    for scene in ([first, last] if mode == 'synced' else [first]):
        person = next(p for p in scene['participants'] if p['name'] == '阿旧')
        if mode != 'text-only':
            person.update(name='江涛', identity_id='江涛')
        if mode == 'person-only':
            continue
        item = scene['items'][0]
        item['text'] = item['text'].replace('阿旧', '江涛')
    return AdoptedScript.model_validate(draft)


def test_shared_look_preserves_distinct_actions_and_positions():
    script, objects, look = two_ages()
    person, = objects
    print(person)
    assert person.source_id == '林渡'
    assert [(use.participant_id, use.state, use.position, str(use.look_id)) for use in person.uses] == [
        ('young', '伸手', '桌左', str(look.id)), ('old', '退后', '桌右', str(look.id))]
    for pid, item, action, position in [('young', 'offer', '青年林渡伸手。', '桌左'),
                                        ('old', 'step', '老年林渡退后。', '桌右')]:
        movement = direction_scope(plan(script), item, profession='blocking')
        assert movement.blocking['positions'] == {pid: position}
        assert movement.scenes[0]['items'][0]['text'] == action
        performance = direction_scope(plan(script), pid, profession='performance')
        assert performance.performance['position'] == position


def two_ages():
    script = AdoptedScript(origin='manual', source_text='', scenes=[
        dict(id='room', participants=[
            dict(id='young', name='青年林渡', identity_id='林渡', position='桌左'),
            dict(id='old', name='老年林渡', identity_id='林渡', position='桌右')],
            items=[dict(id='offer', kind='action', text='青年林渡伸手。', participant_ids=['young']),
                   dict(id='step', kind='action', text='老年林渡退后。', participant_ids=['old'])])])
    look = SharedLook(id=uuid4(), object_id='identity:林渡', name='共用形象', description='灰衫')
    arrangements = {}
    for pid, item, position, state in [('young', 'offer', '桌左', '伸手'), ('old', 'step', '桌右', '退后')]:
        edit = ParticipantArrangement(scene_id='room', participant_id=pid, item_id=item, position=position,
                                      state=state, separate=False, look_id=look.id)
        arrangements = arranged(script, arrangements, edit)
    objects = enumerate_objects(script, arrangements=arrangements)
    validate_looks(objects, [look.model_dump(mode='json')], [])
    return script, objects, look
