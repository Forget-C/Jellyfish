"""S06d 第 56 票。沿用交接原稿，以公开任务回执和章节重开核对。"""
from copy import deepcopy
import json

import pytest

from .controlled import CHAPTER
from .handover import inputs
from .test_fact_batches import facts_task
from .test_owner_correction import call, feedback


def identities(raw):
    return [dict(unit=1, name=name, excerpt=raw[raw.index(name):raw.index(name)+4], reason='直接出现',
                 attributes=dict(kind='object' if name == '眼镜' else 'person'),
                 aliases=[dict(unit=1, excerpt=name, occurrence=i+1) for i in range(raw.count(name))])
            for name in ('工程师', '林渡', '眼镜', '阿旧')]


def original(event, ids, wrong, *, transfer_only=False):
    raw = inputs().raw_text

    def quote(text, offset=0):
        return dict(start=raw.index(text, offset), excerpt=text)

    def actor(name, role, offset):
        return dict(quote(name, offset), identity_id=ids[name], role=role)

    line = raw[8:22]
    delivery = dict(event(line), action='递给', outcome=quote('递给阿旧'),
                    transfer=dict(giver=8, item=15, recipient=19), participants=[
                        actor('林渡', '递交者', 8), actor('阿旧', '接收方', 8), actor('眼镜', '被递交物', 8)])
    link = dict(quote(line), action='递给', source_start=11, target_start=15)
    owner = dict(quote(line), code='owns', scope='现实', source=ids['工程师'], target=ids['眼镜'], event_links=[link])
    findings = [dict(claim=owner, kind='客观归属', reason='工程师的眼镜', counter=[], owner_anchor=quote('工程师', 8))]
    claim = owner
    if wrong:
        claim = dict(owner, source=ids['林渡'], event_links=[dict(link, source_start=8)])
        findings.insert(0, dict(claim=claim, kind='转交', reason='只证明递交', counter=[]))
    else:
        delivery['participants'].append(actor('工程师', '仅关联', 8))
    if transfer_only:
        return dict(events=[delivery], relations=[claim]), dict(findings=findings)
    thought = dict(event(raw[22:34]), action='误以为', participants=[
        actor('阿旧', '认知者', 22), actor('林渡', '认知中的物主', 22), actor('眼镜', '认知中的物件', 22)],
        cognition=dict(quote('眼镜属于林渡'), stance='误认', scope='现实', basis=quote('误以为')))
    speech = dict(event(raw[34:]), action='澄清', participants=[actor('林渡', '原说话者', 34)],
                  statement=dict(quote('眼镜属于工程师'), scope='现实', channel='对话', stance='肯定'))
    return dict(events=[delivery, thought, speech], relations=[claim]), dict(findings=findings)


@pytest.mark.parametrize('wrong', [True, False])
@pytest.mark.parametrize('state,mode', [
    ('empty', 'direct'), ('pending', 'direct'), ('merged', 'direct'),
    ('empty', 'tool'), ('empty', 'batch'), ('empty', 'resume'),
])
def test_original(wrong, state, mode):
    raw = inputs().raw_text

    def prepare(client, before):
        assert not before['source_identities']
        if state == 'empty':
            return
        people = [dict(i, source='manual', mentioned_only=False) for i in inputs(True).identities]
        for person in people:
            name = person['name']
            person['attributes'] = dict(kind='object' if name == '眼镜' else 'person')
            person['aliases'] = [dict(start=i, end=i+len(name), excerpt=name)
                                 for i in range(person['end'], len(raw)) if i != 11 and raw.startswith(name, i)]
        draft = dict(source_identities=people)
        if state == 'pending':
            people[0]['references'] = [dict(start=11, end=14, excerpt='工程师', certainty='有倾向',
                                            targets=['person-0'], reason='同一称谓尚待核对')]
        if state == 'merged':
            people.append(dict(people[0], aliases=[], id='owner', start=11, end=14, mentioned_only=True))
            change = dict(source='owner', target='person-0', reason='两处工程师指同一人')
            draft['identity_changes'] = [change]
            preview = client.post(CHAPTER + '/identity-preview', json=draft).raise_for_status().json()['data']
            change['confirmation'] = preview['confirmation']
        client.patch(CHAPTER, json=dict(draft, expected_basis_version=before['basis_version'])).raise_for_status()

    roster = identities(raw) if state == 'empty' else []
    interrupt = 'return-3' if mode == 'resume' else None
    with facts_task(raw, roster, prepare=prepare, interrupt=interrupt) as (read, analyze, event, batch, replies, receipts):
        before = read()
        assert len(before['source_identities']) == (0 if state == 'empty' else 4)
        if state == 'empty':
            assert not json.loads(receipts[1]['request']['messages'][-1]['content'])['identities']
        people = before['source_identities'] or before['understanding']['identity_reading']['identities']
        ids = {p['name']: p['id'] for p in people}
        body, review = original(event, ids, wrong)
        if mode in ('tool', 'resume'):
            replies.append((call('submit_facts', body=json.dumps(body)), 'tool_calls'))
            body = {}
        if mode == 'batch':
            batch(*body['events'][1:])
            body['events'] = body['events'][:1]
        replies.append((json.dumps(body), 'stop'))
        if mode == 'direct':
            replies.append((leave_opening_unresolved, 'stop'))
        replies.append((json.dumps(review), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        saved = read()['understanding']
        assert result['events'] == saved['events']
        assert saved == read()['understanding']
        assert before['source_identities'] == read()['source_identities']
        assert set(ids) == {'林渡', '眼镜', '工程师', '阿旧'}
        delivery, thought, speech = sorted(saved['events'], key=lambda e: e['start'])
        assert delivery['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        assert thought['cognition']['truth'] is False
        assert speech['statement']['excerpt'] == '眼镜属于工程师'
        if state == 'pending':
            assert not result['goal']['complete']
            assert not any(not r.get('pending_review') for r in saved.get('relations', []))
            assert not any(p['role'] == '仅关联' for p in delivery['participants'])
            return
        assert len(receipts) == 4 + (state == 'empty')
        if mode in ('tool', 'resume'):
            assert feedback(receipts[3]['request'], 'submit_facts')['candidates']['events'] == 3
        blind = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert blind['raw_text'] == raw and blind['review_objects'] == [ids['眼镜']]
        assert 'relations' not in blind
        assert bool(result['stages'][0].get('withdrawn_ownership')) == wrong
        assert delivery['participants'][-1]['role'] == '仅关联'
        assert delivery['participants'][-1]['identity_id'] == ids['工程师']
        owner, = saved['relations']
        assert owner['target'] == ids['眼镜'] and owner['event_links'][0]['source_start'] == 11
        assert result['relations'] == [owner]
        assert owner['source'] == ids['工程师'] and not owner.get('pending_review'), result


def leave_opening_unresolved(request):
    """保留历史未交首句的候选，核实真实缺口已送达。"""
    gaps = json.loads(request['messages'][-1]['content'])['coverage_gaps']
    assert gaps[0]['span'] == [0, 8] and gaps[0]['actions']
    return '{}'


def variant(case, raw, event, ids):
    first, rest = raw[8:].split('。', 1)
    line = first + '。'

    def mark(text, start=8):
        return dict(start=raw.index(text, start), excerpt=text)

    def actor(name, role, start=8):
        return dict(mark(name, start), identity_id=ids[name], role=role)

    def relation(name, text, code='owns', **values):
        return dict(mark(text), source=ids[name], target=ids['眼镜'], code=code, scope='现实', **values)

    if case == '受托':
        delivery = dict(event(line), action='收好', participants=[actor('林渡', '保管者'), actor('眼镜', '保管物')])
        return dict(events=[delivery], relations=[relation('林渡', line, 'keeps')])
    if case in ('旁听', '后来'):
        # 保留原稿及其早先的误认，只在末尾追加事实。
        body, _ = original(event, ids, False)
        extra = raw[46:]
        if case == '旁听':
            body['events'].append(dict(event(extra), action='听到', participants=[actor('工程师', '听者', 46)],
                                       reception=dict(mark('澄清', 46), channel='旁听', basis=mark('听到', 46))))
        else:
            body['relations'].extend([relation(name, extra, period=dict(change=change, when='次日'))
                                      for name, change in [('工程师', 'ended'), ('林渡', 'started')]])
        return body
    people = [actor('林渡', '递交者'), actor('眼镜', '被递交物'), actor('阿旧', '接收方')]
    delivery = dict(event(line), action='递给', participants=people)
    if case == '未接住':
        delivery['outcome'] = mark('未接住')
        return dict(events=[delivery], relations=[relation('工程师', line)])
    delivery.update(outcome=mark('递给阿旧'), transfer=dict(giver=8, item=people[1]['start'], recipient=people[2]['start']))
    if case in ('亲递', '共有'):
        names = ['林渡'] if case == '亲递' else ['林渡', '工程师']
        return dict(events=[delivery], relations=[relation(name, rest) for name in names])
    word = '相信' if case == '相信' else '误以为'
    start = 8 + len(line)
    thought = dict(event(rest), action=word, participants=[
        actor('阿旧', '认知者', start), actor('林渡', '认知中的物主', start), actor('眼镜', '认知中的物件', start)],
        cognition=dict(mark('眼镜属于林渡'), stance=case, scope='现实', basis=mark(word)))
    return dict(events=[delivery, thought], relations=[])


@pytest.mark.parametrize('case,expected', [
    ('亲递', [('owns', '林渡')]), ('未接住', [('owns', '工程师')]), ('受托', [('keeps', '林渡')]),
    ('共有', [('owns', '林渡'), ('owns', '工程师')]), ('相信', []), ('误认', []),
    ('旁听', [('owns', '工程师')]), ('后来', [('owns', '工程师'), ('owns', '工程师'), ('owns', '林渡')]),
])
def test_variants(case, expected):
    from .test_story_ten import scenario

    raw = ''.join(row['excerpt'] for row in scenario(case)['classifications'])
    with facts_task(raw, identities(raw)) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body = variant(case, raw, event, ids)
        replies.append((json.dumps(body), 'stop'))
        replies.append((leave_opening_unresolved, 'stop'))
        claims = [r for r in body['relations'] if r['code'] == 'owns']
        if claims:
            review = dict(findings=[dict(claim=c, kind='客观归属', reason=c['excerpt'], counter=[]) for c in claims])
            replies.append((json.dumps(review), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == 4 + bool(claims)
        saved = read()['understanding']
        assert saved == read()['understanding']
        assert task['result']['events'] == saved['events']
        relations = saved.get('relations', [])
        assert [(r['code'], r['source']) for r in relations] == [(code, ids[name]) for code, name in expected]
        assert all(r['target'] == ids['眼镜'] and not r.get('pending_review') and not r.get('qualifiers') for r in relations)
        delivery, *others = saved['events']
        if case in ('受托', '未接住'):
            assert not delivery.get('transfer')
            if case == '未接住':
                assert delivery['outcome']['excerpt'] == '未接住'
        else:
            assert delivery['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        if case in ('相信', '误认', '旁听', '后来'):
            thought, *others = others
            assert thought['cognition']['stance'] == ('相信' if case == '相信' else '误认')
            assert thought['cognition'].get('truth') is (None if case == '相信' else False)
        if case in ('旁听', '后来'):
            speech, *others = others
            assert speech['statement']['excerpt'] == '眼镜属于工程师'
        if case == '旁听':
            heard, = others
            assert heard['reception']['channel'] == '旁听'
            assert [p['identity_id'] for p in heard['participants']] == [ids['工程师']]
        else:
            assert not others
        if case == '后来':
            assert [r['period'] for r in relations[1:]] == [dict(change=c, when='次日') for c in ('ended', 'started')]


def handover_basis(wrong):
    basis = inputs(True)
    raw = basis.raw_text
    basis.authorized = [[0, len(raw)]]
    basis.classifications = [dict(start=0, end=len(raw), excerpt=raw, category='剧情正文')]
    ids = {p['name']: p['id'] for p in basis.identities}
    for person in basis.identities:
        name = person['name']
        person['attributes'] = dict(kind='object' if name == '眼镜' else 'person')
        person['aliases'] = [dict(start=i, end=i+len(name), excerpt=name)
                             for i in range(person['end'], len(raw)) if raw.startswith(name, i)]

    def event(line):
        return dict(start=raw.index(line), excerpt=line, nature='实际发生', layer='现实', story_time='待定', audience='可见')

    return basis, ids, *original(event, ids, wrong)


@pytest.mark.parametrize('case', ['linked', 'missing', 'unrelated', 'qualified', 'prior'])
def test_mistaken_owner_needs_independent_counterevidence(case):
    from app.services.chapters.ownership_evidence import restore_owner
    from app.services.chapters.story_analysis import FactBatches

    basis, ids, body, review = handover_basis(False)
    owner, = body['relations']
    if case == 'qualified':
        owner['restriction'] = '仅限旧事'
    if case == 'prior':
        basis.prior['relations'] = [dict(owner, end=22, restriction='', decision=dict(reason='创作者待核对'))]
    batches = FactBatches(basis)
    first = batches.submit(json.dumps(body))
    assert any(q['need'] == '核实真实归属' for q in first.stages[0]['questions'])
    proof = dict(start=8, excerpt=basis.raw_text[8:22])
    if case == 'unrelated':
        proof = dict(start=0, excerpt=basis.raw_text[:8])
    review['findings'].append(dict(
        claim=dict(start=22, excerpt=basis.raw_text[22:34], source=ids['林渡'], target=ids['眼镜'],
                   code='owns', scope='现实'),
        kind='误认', reason='阿旧误以为', counter=[] if case == 'missing' else [proof]))
    result = restore_owner(batches, json.dumps(review))
    assert any(q['need'] == '核实真实归属' for q in result.stages[0]['questions']) == (case != 'linked')
    assert result.events[1].cognition.truth is False
    assert [r['source'] for r in result.relations] == [ids['工程师']]


@pytest.mark.parametrize('case', ['误认', '待辨', '无独立依据', '无转交排除', '非认知原句', '反证错位'])
def test_repair_with_separate_view(case):
    from app.services.chapters.ownership_evidence import restore_owner
    from app.services.chapters.story_analysis import FactBatches

    basis, ids, body, review = handover_basis(True)
    body['events'][0]['participants'].append(dict(start=11, excerpt='工程师', identity_id=ids['工程师'], role='仅关联'))
    review['findings'].append(dict(
        claim=dict(start=22, excerpt=basis.raw_text[22:34], source=ids['林渡'], target=ids['眼镜'],
                   code='owns', scope='现实'),
        kind='待辨' if case == '待辨' else '误认', reason='阿旧的看法',
        counter=[dict(start=8, excerpt=basis.raw_text[8:22])]))
    if case == '无独立依据':
        review['findings'].pop(1)
    if case == '无转交排除':
        review['findings'].pop(0)
    if case == '非认知原句':
        review['findings'][-1]['claim'].update(start=8, excerpt=basis.raw_text[8:22])
    if case == '反证错位':
        review['findings'][-1]['counter'] = [dict(start=0, excerpt=basis.raw_text[:8])]
    batches = FactBatches(basis)
    first = batches.submit(json.dumps(body))
    assert first.relations[0]['pending_review']
    result = restore_owner(batches, json.dumps(review))
    assert result.events == first.events
    assert [r['source'] for r in result.relations if not r.get('pending_review')] == (
        [ids['工程师']] if case == '误认' else [])
    assert any(q['need'] == '核实真实归属' for q in result.stages[0]['questions']) == (case != '误认')


@pytest.mark.parametrize('error', ['source', 'target', 'both', 'cross', 'pending', 'restore'])
def test_first_batch_and_review_are_separate(error):
    """V1 原文不变。合法端点只证明结构完整，必须另查正向依据。"""
    from app.services.chapters.ownership_evidence import restore_owner
    from app.services.chapters.story_analysis import FactBatches
    from app.services.directing.errors import DirectingOutputError

    basis, ids, body, review = handover_basis(True)
    raw = basis.raw_text
    batches = FactBatches(basis)
    link, = body['relations'][0]['event_links']
    if error in ('source', 'both'):
        link['source_start'] = 19
    if error in ('target', 'both'):
        link['target_start'] = 8
    if error == 'cross':
        link.update(start=34, excerpt=raw[34:], action='澄清', source_start=34, target_start=38)
    if error not in ('pending', 'restore'):
        with pytest.raises(DirectingOutputError, match='关系端点'):
            batches.submit(json.dumps(body))
        return
    first = batches.submit(json.dumps(body))
    assert first.relations[0]['pending_review'] and first.relations[0]['source'] == ids['林渡']
    assert 'review_reason' not in first.relations[0]
    if error == 'pending':
        review['findings'].pop()
    result = restore_owner(batches, json.dumps(review))
    assert result.events[1:] == first.events[1:]
    assert result.events[0].transfer == first.events[0].transfer
    confirmed = [row['source'] for row in result.relations if not row.get('pending_review')]
    assert confirmed == ([] if error == 'pending' else [ids['工程师']])


@pytest.mark.parametrize('case', ['repair', 'repeat'])
def test_targeted_repair_and_repeated_error(case):
    """工具实收反馈后只改错端，重复误报不能自行补足依据。"""
    raw = inputs().raw_text
    with facts_task(raw, identities(raw)) as (read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, case == 'repeat')
        first = deepcopy(body)
        if case == 'repair':
            first['relations'][0]['event_links'][0]['source_start'] = 19
        else:
            review['findings'].pop()
        replies.append((call('submit_facts', body=json.dumps(first)), 'tool_calls'))

        def respond(request):
            receipt = feedback(request, 'submit_facts')
            if case == 'repair':
                assert '关系端点 source [19]' in receipt['issue']
            else:
                assert receipt['pending_review'] == [0]
            return json.dumps(body)

        replies.append((respond, 'stop'))
        if case == 'repair':
            replies.append((leave_opening_unresolved, 'stop'))
        replies.append((json.dumps(review), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == 5 + (case == 'repair')
        saved = read()['understanding']
        assert saved == read()['understanding']
        assert task['result']['relations'] == saved['relations']
        assert task['result']['events'] == saved['events']
        delivery, thought, speech = saved['events']
        assert delivery['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        assert thought['cognition']['truth'] is False and speech['statement']['excerpt'] == '眼镜属于工程师'
        relation, = saved['relations']
        if case == 'repair':
            assert relation['source'] == ids['工程师'] and not relation.get('pending_review')
        else:
            assert relation['pending_review'] and not task['result']['goal']['complete']


@pytest.mark.parametrize('ending,outcome,accepted', [
    ('稳稳接住', '接住', True), ('接住，旁人没动', '接住', True),
    ('接住了', '接住', True), ('没有接住', '没有接住', False),
    ('未接住', '接住', False), ('拒收', '拒收', False), ('转身', '转身', False),
])
def test_transfer_needs_a_positive_result(ending, outcome, accepted):
    from app.services.chapters.story_analysis import FactBatches
    from .test_chapter_relations import chapter

    raw = '林渡递出铜表，阿旧' + ending + '。'
    basis = chapter(raw)
    basis.identities.append(dict(id='a', name='阿旧', start=7, end=9, excerpt='阿旧', attributes=dict(kind='person')))
    event = dict(start=0, excerpt=raw, action='递出', nature='实际发生', layer='现实',
                 story_time='待定', audience='可见', outcome=dict(start=raw.index(outcome), excerpt=outcome),
                 participants=[dict(start=p['start'], excerpt=p['name'], identity_id=p['id'], role=role)
                               for p, role in zip(basis.identities, ['递交者', '被递交物', '接收方'])],
                 transfer=dict(giver=0, item=4, recipient=7))
    result = FactBatches(basis).submit(json.dumps(dict(events=[event])))
    delivery, = result.events
    assert result.stages[0]['complete'] == accepted
    assert delivery.action == '递出'
    assert bool(delivery.transfer) == accepted


@pytest.mark.parametrize('suffix', ['，阿旧缩手躲开，铜表掉在地上', '，铜表却落在地上', ''])
def test_direction_alone_cannot_override_a_following_result(suffix):
    from app.services.chapters.story_analysis import FactBatches
    from .test_chapter_relations import chapter

    raw = '林渡把铜表递给阿旧' + suffix + '。'
    basis = chapter(raw)
    basis.identities.append(dict(id='a', name='阿旧', start=7, end=9, excerpt='阿旧', attributes=dict(kind='person')))
    event = dict(start=0, excerpt=raw, action='递给', nature='实际发生', layer='现实',
                 story_time='待定', audience='可见', outcome=dict(start=5, excerpt='递给阿旧'),
                 participants=[dict(start=p['start'], excerpt=p['name'], identity_id=p['id'], role=role)
                               for p, role in zip(basis.identities, ['递交者', '被递交物', '接收方'])],
                 transfer=dict(giver=0, item=3, recipient=7))
    result = FactBatches(basis).submit(json.dumps(dict(events=[event])))
    delivery, = result.events
    assert delivery.action == '递给'
    assert bool(delivery.transfer) == (not suffix)
    assert result.stages[0]['complete'] == (not suffix)
    if suffix:
        assert result.stages[0]['questions'] == [dict(start=5, excerpt='递给阿旧', need='核对交接结果')]


@pytest.mark.parametrize('ending,second,accepted', [
    ('接住了', 'a', True), ('未接住', 'a', False),
    ('接住了', 'b', False), ('接住了', None, False),
])
def test_repeated_recipient_requires_same_reference(ending, second, accepted):
    """第二分句中的同名接收者必须另有同一身份依据。"""
    from app.services.chapters.story_analysis import FactBatches
    from .test_chapter_relations import chapter

    raw = '林渡把铜表递给阿旧，阿旧' + ending + '。'
    basis = chapter(raw)
    for key, start in [('a', 7), ('b', 10)]:
        if key == 'a' or second == 'b':
            basis.identities.append(dict(id=key, name='阿旧', start=start, end=start + 2,
                                         excerpt='阿旧', attributes=dict(kind='person')))
    if second == 'a':
        basis.identities[-1]['aliases'] = [dict(start=10, end=12, excerpt='阿旧')]
    event = dict(start=0, excerpt=raw, action='递给', nature='实际发生', layer='现实',
                 story_time='待定', audience='可见', outcome=dict(start=10, excerpt=raw[10:-1]),
                 participants=[dict(start=p['start'], excerpt=p['name'], identity_id=p['id'], role=role)
                               for p, role in zip(basis.identities, ['递交者', '被递交物', '接收方'])],
                 transfer=dict(giver=0, item=3, recipient=7))
    result = FactBatches(basis).submit(json.dumps(dict(events=[event])))
    delivery, = result.events
    assert bool(delivery.transfer) == accepted
    assert result.stages[0]['complete'] == accepted


@pytest.mark.parametrize('case', ['错句', '补交', '限额', '空反馈', '无进展', '恢复'])
def test_missing_handler(case):
    """同一交接回读漏掉经手者时，只补该物件，保留原反证和独立动作。"""
    raw = inputs().raw_text
    recovered = case in ('补交', '恢复')
    with facts_task(raw, identities(raw), request_cap=2 if case == '限额' else None,
                    interrupt='return-3' if case == '恢复' else None) as (
            read, analyze, event, _, replies, receipts):
        ids = {p['name']: p['id'] for p in read()['understanding']['identity_reading']['identities']}
        body, review = original(event, ids, True)
        body['events'][0]['participants'].append(dict(start=11, excerpt='工程师', identity_id=ids['工程师'], role='仅关联'))
        body['events'].insert(0, dict(event(raw[:8]), action='在车间外', participants=[
            dict(start=0, excerpt='工程师', identity_id=ids['工程师'], role='主体')]))
        transfer = review['findings'].pop(0)
        review['findings'].append(dict(
            claim=dict(start=22, excerpt=raw[22:34], source=ids['林渡'], target=ids['眼镜'], code='owns', scope='现实'),
            kind='误认', reason='阿旧的看法', counter=[dict(start=8, excerpt=raw[8:22])]))

        if case == '错句':
            review['findings'][-1]['claim'].update(start=8, excerpt=raw[8:22])

        def respond(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['raw_text'] == raw
            if 'review_objects' in payload:
                assert payload['review_objects'] == [ids['眼镜']] and 'relations' not in payload
                return json.dumps(review)
            assert {p['id'] for p in payload['identities']} == set(ids.values())
            return json.dumps(body)

        def supplement(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['raw_text'] == raw and payload['review_objects'] == [ids['眼镜']]
            assert payload['review_spans'] == [[8, 22]] and payload['review_gap'] == '补查交接经手者'
            assert not {'relations', 'events', 'findings', 'suggestion'} & payload.keys()
            if case == '空反馈':
                return ''
            return json.dumps(dict(findings=[transfer]) if recovered else review)

        replies.extend([(respond, 'stop'), (respond, 'stop'), (supplement, 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task.get('error')
        result = task['result']
        assert result['budget']['task']['used']['requests'] == (2 if case in ('限额', '错句') else 3)
        assert len(receipts) == (4 if case in ('限额', '错句') else 5)
        saved = read()['understanding']
        assert result['events'] == saved['events'] and len(saved['events']) == 4
        assert saved['events'][1]['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        assert [r['source'] for r in saved['relations'] if not r.get('pending_review')] == (
            [ids['工程师']] if recovered else [])
        assert result['goal']['complete'] == recovered, result['stages']
