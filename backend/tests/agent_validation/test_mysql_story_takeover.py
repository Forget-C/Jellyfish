"""T15、T28 在修正回执交界处接管，每个节点独占新库。"""
import os

import pytest

from tests.isolated_mysql import TARGET_ENV
from .controlled import CHAPTER, analyze
from .handover import inputs
from .test_owner_correction import call
from .test_story_correction import check_repaired, edit, transfer
from .test_story_f637 import finish

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def resume(timing, **kwargs):
    body, owner = transfer()
    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'),
              (lambda req: edit(req, owner), 'tool_calls')]
    return analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                   variant='C', candidate_requests=3, mysql=True, rounds=rounds, takeover=timing,
                   final_reply=finish, **kwargs)


@pytest.mark.parametrize('timing', ['before', 'after'])
def test_resume_edit(timing):
    with resume(timing) as run:
        check_repaired(run)
        assert len(run.requests) == 3 and finish(run.requests[-1]) != '{}'
        for layer in ('task', 'operation'):
            settled = run.result['result']['budget'][layer]['settled']
            assert (settled['requests'], settled['tools'], settled['corrections']) == (3, 2, 1)
            assert (settled['input'], settled['output']) == (720, 225)


@pytest.mark.parametrize('change', ['manual', 'version', 'cancel'])
def test_protect_change(change):
    def revise(client, task, chapter):
        if change == 'cancel':
            client.post(task + '/cancel', json={}).raise_for_status()
            return
        patch = dict(expected_basis_version=chapter['basis_version'])
        if change == 'manual':
            note, = chapter['source_explanations']
            patch['source_explanations'] = [dict(note, text='阿旧只是暂时保管眼镜。')]
        else:
            patch['raw_text'] = '已修改正文。'
        client.patch(CHAPTER, json=patch).raise_for_status()

    with resume('after', during=revise) as run:
        assert len(run.requests) == 3 and finish(run.requests[-1]) != '{}'
        assert not (run.after['understanding'] or {}).get('events')
        if change == 'cancel':
            assert run.result['status'] == 'cancelled' and run.before == run.after
        else:
            assert run.result['status'] == 'succeeded'
            assert run.result['result']['applied'] is False
            assert '依据已变化' in run.result['result']['not_applied_reason']
            if change == 'manual':
                assert run.after['source_explanations'][0]['text'] == '阿旧只是暂时保管眼镜。'
            else:
                assert run.after['raw_text'] == '已修改正文。'
