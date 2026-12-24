"""T15、T28 在合成任务停机期间更改依据或取消。"""
from uuid import uuid4

import pytest

from .controlled import CHAPTER, analyze
from .handover import inputs
from .story_handover import story_candidate
from .test_story_delivery import deliver
from .test_story_f637 import check_f637, f637


def test_cancel_after_edit():
    def cancel(client, task, _chapter):
        client.post(task + '/cancel', json={}).raise_for_status()

    with f637(interrupt='call-5', paused=cancel) as run:
        assert run.result['status'] == 'cancelled'
        assert run.before == run.after
        assert run.result['result']['budget']['task']['used']['requests'] == 4


def completed(point):
    with f637(interrupt=point) as run:
        check_f637(run)
        assert len(run.requests) == 5
        budget = run.result['result']['budget']
        for scope in ('task', 'operation'):
            used = budget[scope]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (5, 4, 1)
        return run.after['understanding']['events']


@pytest.fixture(scope='module')
def uninterrupted():
    return completed(None)


@pytest.mark.parametrize('point', [
    'return-2', 'call-3', 'return-3', 'call-4', 'return-4', 'call-5', 'return-5', 'adopted',
])
def test_resume(point, uninterrupted):
    assert completed(point) == uninterrupted


def test_manual_explanation_before_adoption():
    def clarify(client, _task, chapter):
        note, = chapter['source_explanations']
        change = dict(source_explanations=[dict(note, text='阿旧只是暂时保管眼镜。')],
                      expected_basis_version=chapter['basis_version'])
        client.patch(CHAPTER, json=change).raise_for_status()

    with f637(interrupt='return-5', paused=clarify) as run:
        assert run.after['source_explanations'][0]['text'] == '阿旧只是暂时保管眼镜。'
        assert run.result['status'] == 'failed' and '依据' in run.result['error']
        assert not run.after['understanding'].get('events')


def test_change_before_corrected_submission():
    with f637(interrupt='return-4', change_source=True) as run:
        assert run.result['status'] == 'failed' and '依据' in run.result['error']
        assert not (run.after['understanding'] or {}).get('events')


@pytest.mark.parametrize('point', [None, 'call-2', 'return-2'])
def test_ownership_review(point):
    run, receipt, _ = deliver(story_candidate(), interrupt=point)
    assert receipt['ownership_review'] and not receipt['issues']
    if point == 'call-2':
        stage, = run.result['result']['stages']
        assert stage['outcomes'] == {'reused': [[0, 8], [8, 22], [22, 34], [34, 46]]}
    assert run.result['result']['events'] == run.after['understanding']['events']
    assert run.after['understanding']['events'][1]['relations'][0]['subject'] == 'eng'
    assert run.result['result']['budget']['task']['used']['requests'] == 2


def test_resume_draft():
    draft = str(uuid4())
    with analyze(inputs(True), story_candidate(), draft_id=draft, shared=True, merge_owner=True,
                 verify_scope=True, interrupt='return-1') as run:
        result = run.result['result']
        assert result['draft_id'] == draft and not result['goal']['adopted_events']
        assert result['events'][1]['relations'][0]['kind'] == 'owns'
        assert run.after == run.before and len(run.requests) == 1
