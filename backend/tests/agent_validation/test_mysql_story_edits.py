"""T03、T15 同一缺端的并发定向修正，每个节点独占新库。"""
import json
import os

import pytest

from tests.isolated_mysql import TARGET_ENV
from .controlled import analyze
from .handover import inputs
from .test_owner_correction import call
from .test_story_correction import check_repaired, edit, transfer

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def test_replay_edit():
    body, owner = transfer()

    def pair(request):
        first, = edit(request, owner)
        return [dict(first, id='other'), first]

    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'), (pair, 'tool_calls')]
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=3, mysql=True, rounds=rounds, interrupt='edits',
                 expected_tools=2, final_reply=lambda _: json.dumps(dict(done=True))) as run:
        check_repaired(run)
        other, original = run.requests[-1]['messages'][-2:]
        assert json.loads(other['content']) == json.loads(original['content'])
        for layer in ('task', 'operation'):
            used = run.result['result']['budget'][layer]['used']
            assert (used['tools'], used['requests'], used['corrections'], used['output']) == (2, 3, 1, 225)


def test_lost_edit():
    body, owner = transfer()
    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'),
              (lambda req: edit(req, owner), 'tool_calls')]
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=3, mysql=True, rounds=rounds, interrupt='call-3',
                 final_reply=lambda _: json.dumps(dict(done=True))) as run:
        check_repaired(run)
        for layer in ('task', 'operation'):
            used = run.result['result']['budget'][layer]['used']
            assert (used['tools'], used['requests'], used['corrections'], used['output']) == (2, 3, 1, 225)


@pytest.mark.parametrize('request_id', ['owner', 'other'])
def test_conflicting_edits(request_id):
    body, owner = transfer()

    def pair(request):
        first, = edit(request, owner)
        other, = edit(request, dict(owner, role='接收方'))
        args = json.loads(other['function']['arguments'])
        other['function']['arguments'] = json.dumps(dict(args, request=request_id), ensure_ascii=False)
        return [first, dict(other, id='other')]

    with analyze(inputs(True), {}, shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=3, mysql=True, delivery='tool_calls',
                 rounds=[(call('submit_events', request='first', body=body), 'tool_calls')],
                 final_reply=pair) as run:
        assert run.result['status'] == 'failed' and '工具不可用' in run.result['error']
        assert run.before == run.after
        assert len(run.requests) == 2


def test_changed_request_after_loss():
    body, owner = transfer()
    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'),
              (lambda req: edit(req, owner), 'tool_calls')]

    def retry(request):
        original = json.loads(request['messages'][-1]['content'])
        assert original['complete'] and original['stage']['resolved_relations'] == [[1, 0, 0]]
        ref = next(key for key, path in original['refs'].items() if path == [1, 0, 'event'])
        return call('edit_event', request='replacement', ref=ref, add='participants', value=owner)

    with analyze(inputs(True), {}, shared=True, merge_owner=True, verify_scope=True,
                 variant='C', candidate_requests=3, mysql=True, rounds=rounds, interrupt='call-3',
                 delivery='tool_calls', final_reply=retry) as run:
        check_repaired(run)
        for layer in ('task', 'operation'):
            used = run.result['result']['budget'][layer]['used']
            assert (used['tools'], used['requests'], used['corrections'], used['output']) == (3, 3, 1, 225)
