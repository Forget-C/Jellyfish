"""正式章同任务按实收诊断查证，再按澄清原文补参与者。"""
from copy import deepcopy

import pytest

from app.core.contracts.source_analysis import LocatedEvent

from .controlled import analyze
from .handover import candidate, inputs
from .test_handover import assert_handover
from .test_owner_correction import call, feedback


def decide(request):
    messages = request['messages']
    receipt = next((feedback(dict(messages=[m]), 'submit_events')
                    for m in reversed(messages) if m.get('tool_call_id') == 'submit_events'), {})
    for issue in receipt.get('issues', []):
        link = issue['link']
        if (issue['reasons'] != {'target': '本事件缺少参与者'} or link['kind'] != '所属'
                or '仅补本事件缺失参与者' not in issue['next_actions']
                or link['target'] + '的' + link['subject'] not in issue['excerpt']):
            continue
        if feedback(request, 'submit_events'):
            return call('search_source', query=link['subject'] + '属于')
        for row in feedback(request, 'search_source').get('matches', []):
            text = row['context']
            if '澄清' + row['excerpt'] not in text:
                continue
            owner = text.split('澄清' + row['excerpt'], 1)[1].split('。')[0]
            if owner != link['target']:
                continue
            for ref, path in receipt['refs'].items():
                if path == [*issue['position'][:2], 'event']:
                    return call('edit_event', request='owner', final=True, ref=ref, add='participants',
                                value=dict(role='所有者', name=owner))
    return []


@pytest.mark.parametrize('point', [None, 'call-3', 'edited-3'])
def test_feedback_search(point):
    basis = inputs(True)
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    rounds = [(call('submit_events', request='initial', body=body), 'tool_calls'),
              (decide, 'tool_calls')]
    with analyze(basis, dict(done=True), merge_owner=True, shared=True, rounds=rounds,
                 delivery='tool_calls', final_reply=decide, interrupt=point) as run:
        _, diagnosis, evidence = run.requests
        issue, = feedback(diagnosis, 'submit_events')['issues']
        assert issue['source'] == [8, 22] and issue['position'] == [1, 0, 2]
        assert issue['excerpt'] == basis.raw_text[8:22]
        matches = feedback(evidence, 'search_source')['matches']
        assert [m['start'] for m in matches] == [27, 38]
        result = run.result['result']
        assert result['applied'] and result['goal']['complete']
        assert run.before['source_identities'] == run.after['source_identities']
        assert result['events'] == run.after['understanding']['events']
        assert_handover(basis, [LocatedEvent.model_validate(e) for e in result['events']])
        report = result['budget']
        assert [(r['origin'], r['received']) for r in report['delivery']] == [('agent', 3)]
        record, = report['delivery']
        assert record['original'] == record['material']
        altered = deepcopy(evidence)
        tool = altered['messages'][-1]
        tool['content'] = tool['content'].replace('澄清', '误认')
        assert not decide(altered)
        for scope in ('task', 'operation'):
            used = report[scope]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (3, 3, 1)
        for request in (diagnosis, evidence):
            control = deepcopy(request)
            control['messages'] = [m for m in control['messages'] if m.get('tool_call_id') != 'submit_events']
            assert not decide(control)


def test_repeat_of_identical_diagnosis_is_one_correction():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    submission = call('submit_events', request='initial', body=body)
    with analyze(inputs(True), {'done': True}, merge_owner=True, expected_tools=1, limits={'task': {'corrections': 1}},
                 rounds=[(submission, 'tool_calls'), (submission, 'tool_calls')],
                 final_reply=lambda _: '{"done": true}') as run:
        result = run.result['result']
        assert not result['goal']['complete']
        assert feedback(run.requests[1], 'submit_events') == feedback(run.requests[2], 'submit_events')
        for scope in ('task', 'operation'):
            assert result['budget'][scope]['used']['corrections'] == 1


def test_new_diagnosis_after_endpoint_change_opens_second_round():
    body = candidate()
    transfer = body['classifications'][1]['events'][0]
    transfer['participants'].pop()
    transfer['relations'][2]['target'] = ' '

    def endpoint(request):
        receipt = feedback(request, 'submit_events')
        issue, = receipt['issues']
        if issue['reasons'] != {'target': '端点为空'} or '仅修正本条未决关系' not in issue['next_actions']:
            return []
        owner = issue['excerpt'].split('把')[1].split('的')[0]
        for ref, path in receipt['refs'].items():
            if path == [1, 0, 'relations', 2]:
                return call('edit_event', request='endpoint', ref=ref, final=True,
                            value=dict(issue['link'], target=owner))
        return []

    rounds = [(call('submit_events', request='initial', body=body), 'tool_calls'),
              (endpoint, 'tool_calls')]
    with analyze(inputs(True), {'done': True}, merge_owner=True, rounds=rounds,
                 final_reply=lambda _: '{"done": true}') as run:
        issue, = feedback(run.requests[2], 'edit_event')['issues']
        assert issue['reasons'] == {'target': '本事件缺少参与者'}
        assert issue['link']['target'] == '工程师'
        result = run.result['result']
        assert not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 2]]
        for scope in ('task', 'operation'):
            assert result['budget'][scope]['used']['corrections'] == 2
