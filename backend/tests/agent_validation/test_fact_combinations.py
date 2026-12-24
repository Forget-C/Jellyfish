"""同章、同上游、同操作额度，核对剧情事实分项与补查的实收和采用。"""
import json
from time import monotonic

import pytest

from .test_fact_batches import facts_task


@pytest.mark.parametrize('plan', ['C', 'A', 'B', 'split', 'limited'])
def test_fact_combinations(plan):
    lines = ['林渡举手，他把左镜递给阿旧。', '林渡点头，他把右镜递给小白。']
    proof = '工程师拥有铜表。'
    raw = ''.join(lines) + proof
    names = ['林渡', '林渡', '左镜', '右镜', '阿旧', '小白', '工程师', '铜表']
    identities = [dict(unit=1, name=name, excerpt=lines[i][:4] if i < 2 else name, attributes=dict(
        kind='object' if name in ('左镜', '右镜', '铜表') else 'person'), reason='直接出现') for i, name in enumerate(names)]
    limited = plan == 'limited'
    if limited:
        plan = 'split'
    with facts_task(raw, identities, request_cap=3 if limited else None) as (read, analyze, event, batch, replies, receipts):
        ids = [row['id'] for row in read()['understanding']['identity_reading']['identities']]
        assert len(set(ids)) == 8
        refs = [dict(excerpt='他', occurrence=i+1, targets=[ids[i]], role='主体', reason='承接前句',
                     certainty='已确定', evidence=[line[:4]]) for i, line in enumerate(lines)]
        replies.append((json.dumps(dict(references=refs)), 'stop'))
        result = analyze('references')
        assert result['status'] == 'succeeded', result
        start = len(receipts)
        before = monotonic()
        task = compare(plan, lines, proof, ids, event, batch, replies, analyze, limited)
        assert result['result']['budget']['task']['limits']['requests'] == 3
        assert task['result']['budget']['task']['limits']['requests'] == (3 if limited else 8)
        assert task['status'] == 'succeeded', task
        saved = read()['understanding']
        assert saved['references'] == result['result']['references']
        assert saved['events'] == task['result']['events']
        assert [[p['identity_id'] for p in e['participants']] for e in saved['events']] == [
            [ids[0], ids[2], ids[4]], [ids[1], ids[3], ids[5]]]
        assert [e['transfer'] for e in saved['events']] == [
            dict(ended=ids[0], item=ids[2], started=ids[4]), dict(ended=ids[1], item=ids[3], started=ids[5])]
        assert [(r['code'], r['source'], r['target']) for r in saved['relations']] == [('owns', ids[6], ids[7])]
        requests = [r['request'] for r in receipts[start:]]
        assert all(raw in str(r['messages']) for r in requests)
        if plan in ('split', 'C'):
            assert proof in requests[-1]['messages'][-1]['content']
        if limited:
            assert saved['relations'][0]['pending_review']
            assert task['result']['stages'][0]['review_stop']
            assert not task['result']['goal']['complete']
        else:
            assert not saved['relations'][0].get('pending_review')
            assert task['result']['goal']['complete']
        used = task['result']['budget']['operation']['used']
        assert used['requests'] == len(requests) == {'C': 3, 'A': 2, 'B': 3, 'split': 3 if limited else 4}[plan]
        limits = task['result']['budget']['operation']['limits']
        assert (limits['requests'], limits['tools'], limits['corrections']) == (144, 32, 12)
        print('实收', plan, monotonic() - before, used, task['result']['goal'], limits)


def compare(plan, lines, proof, ids, event, batch, replies, analyze, limited):
    deliveries = []
    for i, line in enumerate(lines):
        row = dict(event(line), action='递给')
        for word, role, index in [('他', '递交者', i), (line[7:9], '被递交物', i+2), (line[11:13], '接收方', i+4)]:
            row['participants'].append(dict(start=row['start']+line.index(word), excerpt=word,
                                            identity_id=ids[index], role=role))
        row['transfer'] = dict(zip(('giver', 'item', 'recipient'), [p['start'] for p in row['participants']]))
        row['outcome'] = dict(start=row['start']+9, excerpt=line[9:13])
        deliveries.append(row)
    link = dict(start=28, excerpt=proof, code='owns', source=ids[6], target=ids[7], scope='现实')
    body = dict(relations=[link])
    if plan in ('A', 'C'):
        body['events'] = deliveries
    else:
        batch(*deliveries)
    if plan != 'split':
        replies.append((json.dumps(body), 'stop'))
    if plan in ('C', 'split'):
        def lookup(request):
            feedback = json.loads(request['messages'][-1]['content'])
            if plan == 'split':
                assert feedback['questions'][0]['start'] == 28, feedback
            else:
                assert feedback['review_objects'] == [ids[7]]
            return [dict(type='function', id='read', function=dict(
                name='search_source', arguments=json.dumps(dict(query='工程师'))))]
        replies.append((lookup, 'tool_calls'))
    if plan == 'split':
        replies.append((json.dumps(body), 'stop'))
    if not limited:
        finding = dict(claim=link, kind='客观归属', reason='原文直接写明', counter=[])
        replies.append((json.dumps(dict(findings=[finding])), 'stop'))
    return analyze('story_facts')
