"""同稿分批、补查及失败隔离，按公开任务回执与章节重读判定。"""
import json
from time import monotonic

import pytest

from .test_fact_batches import facts_task
from .test_owner_correction import call, feedback


@pytest.mark.parametrize('mode', ['whole', 'split', 'missing', 'resume', 'lookup'])
def test_review_delivery(mode):
    first = '灯亮。'
    last = '阿旧拥有怀表。'
    raw = first + last
    identities = [dict(unit=1, name=name, excerpt=name, reason='直接出现', attributes=dict(kind=kind))
                  for name, kind in [('阿旧', 'person'), ('怀表', 'object')]]
    interrupt = 'call-3' if mode == 'resume' else None
    with facts_task(raw, identities, interrupt=interrupt) as (read, analyze, event, _, replies, receipts):
        before = read()['understanding']
        ids = {p['name']: p['id'] for p in before['identity_reading']['identities']}
        claim = dict(code='owns', source=ids['阿旧'], target=ids['怀表'], start=len(first), excerpt=last, scope='现实')

        def propose(request):
            assert json.loads(request['messages'][-1]['content'])['raw_text'] == raw
            body = dict(events=[event(first)])
            if mode in ('split', 'resume', 'lookup'):
                return call('submit_facts', body=json.dumps(body))
            return json.dumps(dict(body, relations=[claim]))

        def supplement(request):
            receipt = feedback(request, 'submit_facts')
            assert receipt['questions'][0]['start'] == len(first)
            return json.dumps(dict(relations=[claim]))

        def review(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['review_objects'] == [ids['怀表']]
            assert payload['raw_text'][len(first):] == last
            if mode in ('missing', 'lookup'):
                return call('search_source', query='怀表')
            return json.dumps(dict(findings=[dict(claim=claim, kind='客观归属', reason='后段明示', counter=[])]))

        start = len(receipts)
        if mode in ('split', 'resume', 'lookup'):
            replies.extend([(propose, 'tool_calls'), (supplement, 'stop')])
        else:
            replies.append((propose, 'stop'))
        replies.append((review, 'tool_calls' if mode in ('missing', 'lookup') else 'stop'))
        if mode == 'lookup':
            def resolve(request):
                assert feedback(request, 'search_source')['matches'][0]['context'] == raw
                return json.dumps(dict(findings=[dict(claim=claim, kind='客观归属', reason='后段明示', counter=[])]))
            replies.append((resolve, 'stop'))
        if mode == 'missing':
            def fail(request):
                assert feedback(request, 'search_source')['matches'][0]['context'] == raw
                return ''
            replies.append((fail, 'stop'))
        now = monotonic()
        task = analyze('story_facts')
        measure(task, receipts[start:], mode, now, raw)
        assert task['status'] == 'succeeded', task
        assert len(receipts) - start == {'whole': 2, 'lookup': 4}.get(mode, 3)
        assert task['result']['goal']['complete'] == (mode != 'missing')
        saved = read()
        facts = saved['understanding']
        assert facts['identity_reading'] == before['identity_reading']
        assert [row['action'] for row in facts['events']] == [first]
        relation, = facts['relations']
        assert (relation['source'], relation['target'], relation['code']) == (ids['阿旧'], ids['怀表'], 'owns')
        assert bool(relation.get('pending_review')) == (mode == 'missing')
        count = len(receipts)
        assert read() == saved and len(receipts) == count

        def rewrite(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['events'] == facts['events']
            return json.dumps(dict(summary='灯亮了。', events=[1], relations=[dict(claim, code='keeps')]))

        replies.append((rewrite, 'stop'))
        now = monotonic()
        outline = analyze('outline')
        assert outline['status'] == 'failed', outline
        assert len(receipts) == count + 1 and 'response' in receipts[-1]
        measure(outline, receipts[count:], 'outline', now, raw)
        assert read() == saved and len(receipts) == count + 1


def measure(task, deliveries, mode, start, raw):
    budget = task['result']['budget']
    assert budget['accepted']['ranges'] == [[0, 10]]
    assert budget['task']['limits']['requests'] == (3 if mode == 'outline' else 8)
    # 各次在途上限分别由提供方实收，逐次释放后可复用。
    limits = [row['request'].get('max_completion_tokens', row['request'].get('max_tokens')) for row in deliveries]
    assert limits[0] == 65536 and all(0 < value <= limits[0] for value in limits)
    for scope in ('operation', 'task'):
        view = budget[scope]
        assert view['used']['requests'] == len(deliveries)
        assert view['released']['output'] + view['settled']['output'] == sum(limits)
        assert view['used'] == view['settled'] and not any(view['reserved'].values())
    repeated = sum(len(raw) for row in deliveries[1:] if raw in str(row['request']['messages']))
    print(mode, '输出上限', limits, '重复正文字数', repeated,
          '等待秒数', round(monotonic() - start, 3), budget['task']['used'])


def test_read_sentence_can_still_lack_a_fact():
    """阅读和交付分别核对。已读第二句并不代表已交付第二句的判断。"""
    with facts_task('阿旧出场。灯亮。') as (read, analyze, event, _, replies, receipts):
        checked = dict(start=5, excerpt='灯亮。', state='checked')
        for invalid in [dict(checked, start=0), dict(checked, state='invented')]:
            replies.append((json.dumps(dict(events=[event('阿旧出场')], readings=[invalid])), 'stop'))
            assert analyze('story_facts')['status'] == 'failed'

        def leave_unresolved(request):
            gap, = json.loads(request['messages'][-1]['content'])['coverage_gaps']
            assert gap['span'] == [5, 8] and gap['excerpt'] == '灯亮。'
            assert 'submit_facts' in gap['actions']
            return '{}'

        count = len(receipts)
        replies.append((json.dumps(dict(events=[event('阿旧出场')], readings=[checked])), 'stop'))
        replies.append((leave_unresolved, 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        assert len(receipts) - count == task['result']['budget']['task']['used']['requests'] == 2
        report = task['result']['coverage']
        assert report['body']['checked'] == [[0, 8]]
        assert not report['complete'] and not task['result']['goal']['complete']
        assert report['questions'] == [dict(start=5, excerpt='灯亮。', need='核实有无新增')]
        assert [row['action'] for row in read()['understanding']['events']] == ['阿旧出场']
