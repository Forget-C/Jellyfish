"""F637 分批取证，在受控提供方边界决定是否继续。"""
import json

import pytest

from .controlled import CHAPTER, analyze
from .handover import inputs, passage
from .test_first_read import call as search
from .test_owner_correction import call, feedback
from .test_story_stop import check_cancelled_response

FIRST = '工程师把眼镜递给林渡。'
GAP = '雨' * 40 + '。'
PREFIX = FIRST + GAP
OWNER = '工程师、林渡与眼镜：前者才拥有，后者并非物主。'
CARE = '工程师、林渡与眼镜：前者托后者保管，产权未明。'


def sample(tail):
    basis = inputs()
    basis.raw_text = PREFIX + tail
    for name in ('工程师', '眼镜', '林渡'):
        start = basis.raw_text.index(name, len(PREFIX))
        basis.identities.append(dict(id=f'person-{start}', name=name, excerpt=name,
                                     start=start, end=start + len(name)))
    return basis


def initial():
    return [passage(FIRST, FIRST[:-1]), passage(GAP, '下雨')]


def test_staged():
    rounds = [(call('submit_events', request='first', body=dict(classifications=initial())), 'tool_calls')]
    with analyze(sample(OWNER), {}, shared=True, variant='C', staged=f'staged-{len(PREFIX)}', candidate_requests=8,
                 rounds=rounds, final_reply=lambda _: '{}') as run:
        assert run.payload['raw_text'].strip() == PREFIX
        assert feedback(run.requests[1], 'submit_events') == {'blocked': '原文定位拒绝：gap [52,75)'}


def test_provider():
    diagnosis = dict(blocked='原文定位拒绝：gap [52,75)')
    def tool(key, **value):
        return dict(role='tool', tool_call_id=key, content=json.dumps(value))
    issue = tool('submit_events', **diagnosis)
    row = dict(start=59, end=61, excerpt='眼镜', reference='a', context=PREFIX[-25:] + OWNER)
    def propose(problem=issue, **changes):
        result = tool('late', status='完整', matches=[dict(row, **changes)])
        return complete(dict(messages=[problem, {}, result]))
    assert not propose({})
    assert not complete(dict(messages=[issue]))
    assert not propose(start=0)
    assert not propose(context=OWNER.split('，', 1)[0])
    assert not propose(reference='')
    assert propose()
    assert finish(dict(messages=[issue])) == '{}'


def lookup(request):
    if feedback(request, 'submit_events').get('blocked') == '原文定位拒绝：gap [52,75)':
        return [search('late', query='眼镜', offset=52)]
    return []


def complete(request):
    result = feedback(request, 'late')
    if result.get('status') != '完整' or len(result.get('matches', [])) != 1:
        return []
    if not lookup(dict(messages=request['messages'][:-2])):
        return []
    row, = result['matches']
    for tail, name, kind in ((OWNER, '工程师', 'owns'), (CARE, '林渡', 'keeps')):
        start = len(PREFIX) + tail.index('眼镜')
        if (row.get('reference') and row['excerpt'] == '眼镜' and row['start'] == start
                and row['end'] == start + 2 and row['context'] == (PREFIX + tail)[start - 32:]):
            record = passage(tail, tail[:-1], participants=[
                dict(ref='actor', name=name, role='仅被谈论', kind='person'),
                dict(ref='item', name='眼镜', role='仅被谈论', kind='object')],
                relations=[dict(subject='actor', kind=kind, target='item', status='成立')])
            return call('submit_events', request='supplement', body=dict(classifications=initial() + [record]))
    return []


def finish(request):
    review = feedback(request, 'submit_events')
    if review.get('complete') and not review['issues'] and complete(dict(messages=request['messages'][:-2])):
        return json.dumps(dict(done=True))
    return '{}'


def staged(tail, *, cap=8, **options):
    rounds = [(call('submit_events', request='first', body=dict(classifications=initial())), 'tool_calls'),
              (lookup, 'tool_calls'), (complete, 'tool_calls')]
    return analyze(sample(tail), dict(done=True), shared=True, variant='C', staged=f'staged-{len(PREFIX)}',
                   candidate_requests=cap, rounds=rounds, final_reply=finish, verify_scope=True, **options)


@pytest.mark.parametrize('tail,name,kind', [(OWNER, '工程师', 'owns'), (CARE, '林渡', 'keeps')])
def test_late(tail, name, kind):
    with staged(tail) as run:
        assert len(run.requests) == 4
        early = str([*run.requests[:2], run.requests[2]['messages'][:-1]])
        assert all(token not in early for token in ('前者才拥有', '前者托后者', '产权未明', '后者并非物主'))
        assert not run.payload.get('prior') and not run.before['understanding'].get('events')
        assert not run.payload.get('decisions') and not run.payload.get('classifications')
        assert lookup(run.requests[1]) and complete(run.requests[2]) and finish(run.requests[3]) != '{}'
        assert run.result['result']['goal']['complete']
        events = run.after['understanding']['events']
        assert events == run.result['result']['events']
        assert [e['excerpt'] for e in events] == [FIRST, GAP, tail]
        assert events[-1]['participants'][0]['name'] == name
        assert [r['kind'] for e in events for r in e.get('relations', [])] == [kind]


@pytest.mark.parametrize('change', ['cancel', 'source'])
@pytest.mark.parametrize('cap', [4, 8])
def test_before_adoption(change, cap):
    def protect(client, task, chapter):
        if change == 'cancel':
            client.post(task + '/cancel', json={}).raise_for_status()
        else:
            client.patch(CHAPTER, json=dict(raw_text=PREFIX + CARE,
                                             expected_basis_version=chapter['basis_version'])).raise_for_status()

    with staged(OWNER, cap=cap, during=protect) as run:
        assert complete(run.requests[2])
        assert finish(run.requests[3]) == json.dumps(dict(done=True))
        assert not run.after['understanding'].get('events')
        if change == 'cancel':
            assert run.status['status'] == 'cancelled'
            check_cancelled_response(run, 4)
        else:
            assert run.after['raw_text'] == PREFIX + CARE
            assert run.result['result']['applied'] is False
            assert run.before['basis_version'] != run.after['basis_version']


@pytest.mark.parametrize('fault,cap', [
    *((fault, cap) for fault in ('diagnosis', 'missing', 'reference', 'counter') for cap in (3, 8)),
    ('review', 8),  # 第四次请求才收到复核结果。
])
def test_worker_stops(fault, cap):
    rounds = [(call('submit_events', request='first', body=dict(classifications=initial())), 'tool_calls')]
    if fault != 'diagnosis':
        rounds.append((lookup, 'tool_calls'))
    if fault == 'review':
        rounds.append((complete, 'tool_calls'))

    def fault_response(request):
        decide = {1: lookup, 2: complete, 3: finish}[len(rounds)]
        assert decide(request) not in ([], '{}')
        messages = request['messages'][:-1]
        if fault in ('reference', 'counter'):
            result = feedback(request, 'late')
            row, = result['matches']
            if fault == 'reference':
                row.update(start=4, end=6, context=FIRST)
            else:
                row['context'] = row['context'].split('，', 1)[0]
            messages.append(dict(request['messages'][-1], content=json.dumps(result)))
        assert decide(dict(messages=messages)) in ([], '{}')
        return '{}'

    with analyze(sample(OWNER), {}, shared=True, staged=f'staged-{len(PREFIX)}', variant='C',
                 candidate_requests=cap, rounds=rounds, final_reply=fault_response) as run:
        assert run.result['status'] == 'failed'
        assert not run.after['understanding'].get('events')
