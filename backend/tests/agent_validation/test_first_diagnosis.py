"""正式章首交诊断与独立复核，按提供方实收和正式章重读核对。"""
import json

from .controlled import analyze
from .handover import candidate, inputs
from .test_owner_correction import call, feedback


def first_submission(body):
    rounds = [(call('submit_events', request='initial', body=body), 'tool_calls')]
    return analyze(inputs(True), {'done': True}, merge_owner=True, rounds=rounds, shared=True,
                   final_reply=lambda _: json.dumps({'done': True}))


def test_missing_participant_blocks_completion():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    with first_submission(body) as run:
        receipt = feedback(run.requests[1], 'submit_events')
        issue, = receipt['issues']
        assert issue['source'] == [8, 22] and issue['position'] == [1, 0, 2]
        assert issue['reasons'] == {'target': '本事件缺少参与者'}
        assert issue['link']['target'] == '工程师'
        assert issue['excerpt'] == '林渡把工程师的眼镜递给阿旧。'
        assert issue['next_actions'] == ['查证原文', '仅补本事件缺失参与者', '保留未决']
        assert not receipt['complete']
        result = run.result['result']
        assert not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert [r['kind'] for r in run.after['understanding']['events'][1]['relations']] == ['持有', '持有']


def test_first_error_without_followup_is_free():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    with analyze(inputs(True), {}, merge_owner=True, limits={'task': {'requests': 1}},
                 delivery='tool_calls', final_reply=lambda _: call('submit_events', request='initial', body=body)) as run:
        assert run.result['result']['pending_relations'] == [[1, 0, 2]]
        for scope in ('task', 'operation'):
            assert run.result['result']['budget'][scope]['used']['corrections'] == 0


def test_transfer_without_ownership_evidence():
    basis = inputs(True)
    basis.raw_text = basis.raw_text[:22].replace('工程师的', '工程师旁')
    body = candidate()
    del body['classifications'][2:]
    passage = body['classifications'][1]
    passage['excerpt'] = passage['events'][0]['audience'] = basis.raw_text[8:]
    transfer = passage['events'][0]
    transfer['participants'].pop()
    transfer['relations'][2]['target'] = '林渡'
    rounds = [(call('submit_events', request='initial', body=body), 'tool_calls')]
    with analyze(basis, {'done': True}, merge_owner=True, rounds=rounds, shared=True,
                 final_reply=lambda _: json.dumps({'done': True})) as run:
        issue, = feedback(run.requests[1], 'submit_events')['issues']
        assert issue['reasons'] == {'ownership': '交接缺少独立所属依据'}
        assert issue['next_actions'] == ['查证原文', '保留未决']
        result = run.result['result']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert not result['goal']['complete']
        assert [r['kind'] for r in run.after['understanding']['events'][1]['relations']] == ['持有', '持有']


def test_correct_submission_and_independent_review_are_free():
    def review(request):
        receipt = feedback(request, 'submit_events')
        return call('event_progress') if receipt.get('complete') else []

    rounds = [(call('submit_events', request='initial', body=candidate(), final=False), 'tool_calls'),
              (review, 'tool_calls')]
    with analyze(inputs(True), {'done': True}, merge_owner=True, rounds=rounds, shared=True,
                 final_reply=lambda _: json.dumps({'done': True})) as run:
        assert feedback(run.requests[2], 'event_progress')['complete']
        result = run.result['result']
        assert result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        assert run.before['source_identities'] == run.after['source_identities']
        for scope in ('task', 'operation'):
            assert result['budget'][scope]['used']['corrections'] == 0


def test_wrong_owner_is_excluded_despite_resolved_identities():
    body = candidate()
    body['classifications'][1]['events'][0]['relations'][2]['target'] = '林渡'
    with first_submission(body) as run:
        issue, = feedback(run.requests[1], 'submit_events')['issues']
        assert issue['reasons'] == {'ownership': '交接缺少独立所属依据'}
        result = run.result['result']
        assert result['events'] == run.after['understanding']['events']
        assert [link['kind'] for link in result['events'][1]['relations']] == ['持有', '持有']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert not result['goal']['complete']
