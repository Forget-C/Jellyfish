"""受控提供方依据实收的本事件问题和引用决定下一次提交。"""
import json

import pytest

from app.core.contracts.source_analysis import LocatedEvent
from .controlled import analyze
from .handover import candidate, inputs
from .test_handover import assert_handover


def call(name, key, **args):
    return [dict(type='function', id=key, function=dict(name=name, arguments=json.dumps(args)))]


def feedback(request, key):
    last = request['messages'][-1]
    if last['role'] == 'tool' and last['tool_call_id'] == key:
        return json.loads(last['content'])
    return {}


@pytest.mark.parametrize('mismatch', [False, True], ids=['owner', 'other_endpoint'])
def test_batches(mismatch):
    body = candidate()
    role = body['classifications'][1]['events'][0]['participants'].pop(0 if mismatch else -1)

    def repair(request):
        state = feedback(request, 'first')
        issues = state.get('issues', [])
        if (len(issues) == 1 and issues[0]['position'] == [1, 0, 2]
                and issues[0]['source'] == [8, 22] and issues[0]['link']['target'] == '工程师'
                and issues[0]['reasons'] == {'target': '本事件缺少参与者'}
                and '有依据的事件角色' in issues[0]['allowed']
                and len(state['events'][1]['relations']) == 2):
            ref = next(k for k, v in state['refs'].items() if v == [1, 0, 'event'])
            return call('edit_event', 'fix', request='two', ref=ref, add='participants', value=role)
        return call('event_progress', 'wrong')

    def finish(request):
        state = feedback(request, 'fix')
        return '{"done": true}' if state.get('complete') and not state['issues'] else '{}'

    basis = inputs(True)
    rounds = [(call('submit_events', 'first', request='one', body=body), 'tool_calls'), (repair, 'tool_calls')]
    answer = {} if mismatch else {'done': True}
    with analyze(basis, answer, merge_owner=True, shared=True, rounds=rounds, final_reply=finish) as run:
        if mismatch:
            assert run.result['status'] == 'failed'
            assert run.after['understanding'] == run.before['understanding']
            return
        assert run.result['result']['applied']
        assert run.result['result']['goal']['complete']
        assert run.result['result']['stages'][0]['resolved_relations'] == [[1, 0, 2]]
        assert_handover(basis, [LocatedEvent.model_validate(e) for e in run.after['understanding']['events']])


def test_unresolved_progress():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()

    def query(request):
        if feedback(request, 'submit').get('issues'):
            return call('event_progress', 'read')
        return call('event_progress', 'wrong')

    def claim(request):
        state = feedback(request, 'read')
        if (state.get('stage', {}).get('pending_relations') == [[1, 0, 2]]
                and state.get('pending') == [[1, 0, 2]] and not state['complete']
                and len(state['events']) == 4 and state['issues'][0]['reasons'].get('target')):
            return '{"done": true}'
        return '{}'

    rounds = [(call('submit_events', 'submit', request='one', body=body), 'tool_calls'), (query, 'tool_calls')]
    with analyze(inputs(True), {'done': True}, shared=True, rounds=rounds, final_reply=claim) as run:
        result = run.result['result']
        assert result and result['applied'] and result['pending_relations'] == [[1, 0, 2]]
        assert result['events'] == run.after['understanding']['events']
        assert len(result['events']) == 4
        goal = result['goal']
        assert goal['target'] == [[0, 46]] and not goal['complete']
        assert goal['adopted_events'] == [[0, 8], [8, 22], [22, 34], [34, 46]]
        assert not result['stages'][0]['complete']
        event = result['events'][1]
        assert [p['name'] for p in event['participants']] == ['林渡', '阿旧', '眼镜']
        assert [r['kind'] for r in event['relations']] == ['持有', '持有']


def test_foreign_read():
    def reject(request):
        state = feedback(request, 'foreign')
        return '{"done": true}' if state == {'blocked': '候选不可用'} else '{}'

    rounds = [(call('submit_events', 'initial', request='one', body=candidate()), 'tool_calls'),
              (call('event_progress', 'foreign', task='other'), 'tool_calls')]
    with analyze(inputs(True), {'done': True}, shared=True, rounds=rounds, final_reply=reject) as run:
        assert run.result['result']['applied']


def test_replayed_submission():
    def repeat(request):
        state = feedback(request, 'submit')
        if state.get('complete'):
            return call('submit_events', 'retry', request='one', body=candidate())
        return call('event_progress', 'wrong')

    def finish(request):
        first = next(m for m in request['messages'] if m.get('tool_call_id') == 'submit')
        return '{"done": true}' if feedback(request, 'retry') == json.loads(first['content']) else '{}'

    rounds = [(call('submit_events', 'submit', request='one', body=candidate()), 'tool_calls'),
              (repeat, 'tool_calls')]
    with analyze(inputs(True), {'done': True}, shared=True, merge_owner=True, rounds=rounds, final_reply=finish, expected_tools=1) as run:
        assert len(run.after['understanding']['events']) == 4


def test_uncertain_completion():
    with analyze(inputs(True), candidate(), shared=True, delivery='content_filter') as run:
        assert run.result['status'] == 'failed'
        assert run.after['understanding'] == run.before['understanding']


def test_truncated_after_verified():
    def finish(request):
        messages = request['messages']
        if ('仅确认' in messages[0]['content'] and '残片' not in str(messages)
                and '模型请求 2/3' in messages[0]['content']
                and '工程师在车间外' in str(messages) and '阿旧误以为' in str(messages)):
            return '{"done": true}'
        return '{}'

    rounds = [(call('submit_events', 'initial', request='one', body=candidate()), 'tool_calls'),
              ('{"残片":', 'length')]
    with analyze(inputs(True), {'done': True}, shared=True, merge_owner=True, rounds=rounds, final_reply=finish) as run:
        assert run.result['result']['applied']
        assert len(run.after['understanding']['events']) == 4


@pytest.mark.parametrize('second_truncated', [False, True])
def test_truncated_first(second_truncated):
    rows = candidate()['classifications']

    def part(left, right, index):
        def reply(request):
            messages = request['messages']
            if (f'只提交 [{left},{right})' in messages[0]['content']
                    and inputs().raw_text in str(messages) and '残片' not in str(messages)
                    and not request.get('tools')):
                return json.dumps(dict(classifications=rows[index:index+2]), ensure_ascii=False)
            return '{}'
        return reply

    rounds = [('{"残片":', 'length'), (part(0, 22, 0), 'stop')]
    with analyze(inputs(True), dict(classifications=rows[2:]), shared=True, merge_owner=True, rounds=rounds,
                 delivery='length' if second_truncated else 'stop',
                 final_reply=None if second_truncated else part(22, 46, 2)) as run:
        if second_truncated:
            assert run.result['status'] == 'failed'
            report = run.result['result']['budget']
            assert report['unprocessed'] == [[22, 46]]
            assert report['verified_ranges'] == [[0, 22]]
            assert [event["action"] for event in report["verified"]["events"]] == ["工程师在车间外", "林渡递眼镜给阿旧"]
            assert report['task']['remaining']['requests'] == 0
            assert run.after['understanding'] == run.before['understanding']
            return
        assert run.result['result']['applied']
        assert len(run.after['understanding']['events']) == 4
        assert run.result['result']['budget']['operation']['used']['requests'] == 3


def test_long_source_resume():
    from .handover import passage
    segments = ['甲' * 6000 + '。', '乙' * 6000 + '。']
    basis = inputs().model_copy(update={'raw_text': ''.join(segments)})

    def reply(index):
        def respond(request):
            data = json.loads(request['messages'][-1]['content'])
            assert data['segment_start'] == index * 6001
            assert data['raw_text'] == segments[index] and request['tools']
            row = passage(data['raw_text'], '进场' if not index else '退场')
            row['events'][0]['audience'] = data['raw_text'][:1]
            return json.dumps(dict(classifications=[row]), ensure_ascii=False)
        return respond

    rounds = [(reply(0), 'stop'), (reply(1), 'stop')]
    with analyze(basis, {'links': []}, shared=True, rounds=rounds, interrupt='return-2') as run:
        assert run.result['status'] == 'succeeded'
        assert [event['action'] for event in run.after['understanding']['events']] == ['进场', '退场']
        assert run.result['result']['budget']['task']['used']['requests'] == 3
