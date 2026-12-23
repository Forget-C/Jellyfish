"""T01 用原文称呼作事件局部引用，以便 F 组也能按明确引用查证。"""
import pytest

from .controlled import analyze
from .handover import inputs
from .test_first_read import call as search
from .test_full_path import first_owner, verified_matches, verified_search
from .test_owner_correction import call, feedback
from .test_story_correction import transfer
from .test_story_f637 import expand, finish


def submit(request):
    name = first_owner(request)
    assert name
    body, _ = transfer()
    body['classifications'][1]['events'][0]['relations'][0]['subject'] = name
    return call('submit_events', request='initial', body=body)


def repair(request, *, explicit=False):
    data = feedback(request, 'submit_events')
    if data:
        material = data['material']
        assert material['scope'] == [[0, 46]]
        first = feedback(dict(messages=request['messages'][:-2]), 'first')
        assert verified_matches(first, material['result'])
        diagnostic = request
    else:
        diagnostic = verified_search(request)
    assert diagnostic and expand(diagnostic)
    receipt = feedback(diagnostic, 'submit_events')
    issue, = receipt['issues']
    assert issue['position'] == [1, 0, 0] and issue['link']['subject'] == '工程师'
    ref = next(k for k, v in receipt['refs'].items() if v == [1, 0, 'event'])
    _, owner = transfer()
    owner['ref'] = issue['link']['subject']
    return call('edit_event', request='owner', ref=ref, add='participants', value=owner, **({'final': True} if explicit else {}))


def execute(group, cap):
    steps = [[search('first', query='工程师', offset=40)], submit]
    if group != 'F':
        steps.append(expand)
    steps.append(repair if group in ('C', 'implicit') else lambda request: repair(request, explicit=True))
    if group in ('C', 'implicit'):
        steps.append(finish)
    steps = steps[:cap]
    last = steps.pop()
    return analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                   rounds=[(step, 'tool_calls') for step in steps], final_reply=last,
                   delivery='stop' if last is finish else 'tool_calls',
                   candidate_requests=cap, variant='E' if group == 'implicit' else group, expected_tools=3 if group == 'F' else None)


def test_program():
    with execute('F', 8) as run:
        result = run.result['result']
        assert result['events'] == run.after['understanding']['events']
        assert result['goal']['complete'] and result['applied']
        assert result['budget']['task']['used']['tools'] == 4


def test_missing_intent():
    with execute('implicit', 8) as run:
        assert feedback(run.requests[-1], 'edit_event')['complete']


@pytest.mark.parametrize('group,cap', [*([('E', 4), ('E', 3)] * 3), ('E', 5), ('C', 4), ('C', 5),
                                      ('C', 6), ('C', 3), ('C', 8), ('E', 8), ('F', 3)])
def test_boundary(group, cap):
    with execute(group, cap) as run:
        result = run.result['result']
        budget = result['budget']
        count = len(run.requests)
        assert '计划预留' in run.first_system
        assert budget['accepted']['limits']['task']['requests'] == cap
        assert all(run.payload['raw_text'] in str(r['messages']) for r in run.requests)
        print(group, cap, '原文重复字符', (count - 1) * len(run.payload['raw_text']),
              '模拟用量', budget['task']['used'])
        assert all(stage['input_tokens'] is None and stage['output_tokens'] is None
                   for stage in budget['stages'].values())
        assert count == min(cap, {'C': 5, 'E': 4, 'F': 3}[group])
        assert budget['task']['remaining']['requests'] == cap - count
        assert result['applied'] and result['events'] == run.after['understanding']['events']
        assert budget['search_results'] == ['完整', '完整']
        repaired = group == 'F' or count >= 4
        assert result['goal']['complete'] == repaired
        if not repaired:
            assert result['pending_relations'] == [[1, 0, 0]]
        else:
            links = result['events'][1]['relations']
            assert [link['subject'] for link in links] == ['工程师', 'lin', 'jiu']
        if count == 5:
            assert feedback(run.requests[-1], 'edit_event')['complete']
        for scope in ('task', 'operation'):
            view = budget[scope]
            used = view['used']
            assert view['reserved'] == view['unknown'] == dict(input=0, output=0)
            assert used == view['settled']
            assert used['requests'] == count and used['tools'] == (4 if repaired else 3)
            assert used['corrections'] == 1
            assert all(0 < value <= view['limits'][key] for key, value in used.items())
