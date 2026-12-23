"""同组判断经一次返回、工具分批及修正后，按原文位置重读。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute

TEXT = '林渡看周宁。他扶他，转身。'
PEOPLE = [dict(id=str(i), start=i*3, end=i*3+2, excerpt=name, name=name,
               source='manual', mentioned_only=False) for i, name in enumerate(['林渡', '周宁'])]
FIRST = dict(excerpt='他', occurrence=1, targets=['0'], role='主体', reason='承接前句',
             certainty='已确定', evidence=['林渡看周宁'])
SECOND = dict(FIRST, occurrence=2, targets=['1'], role='客体')
BAD = dict(SECOND, targets=['missing'])
ACTION = dict(FIRST, excerpt='转身', evidence=[dict(excerpt='他', occurrence=2)])


def run_reading(replies, resume=False):
    assert not (BACKEND / '.env').exists()
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=TEXT, source_identities=PEOPLE,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER+'/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version']))
        if resume:
            assert launch(interrupt='call-2').wait(timeout=30) == 81
            assert not (read()['understanding'] or {}).get('references')
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        if resume:
            assert task['result']['budget']['task']['used']['tools'] == 1
        saved = read()['understanding']
        assert saved['references'] == task['result']['references']
        return saved, receipts


def test_invalid_target_limits_adoption_to_independent_judgments():
    saved, receipts = run_reading([(json.dumps(dict(references=[FIRST, BAD, ACTION], note='已检查')), 'stop')])
    assert len(receipts) == 1
    assert [row['start'] for row in saved['references']] == [6]
    progress = saved['reference_progress']
    assert progress['submitted'] == 3 and progress['verified'] == [6]
    assert [(i['start'], i['issue']) for i in progress['issues']] == [(8, 'unknown_identity'), (10, 'dependency')]
    assert progress['deviations'] == ['note'] and not progress['complete']


@pytest.mark.parametrize('mode', ['once', 'batch', 'correct', 'resume'])
def test_same_verified_targets_across_submissions(mode):
    replies = []
    final = dict(references=[FIRST, SECOND, ACTION])
    if mode != 'once':
        batch = [FIRST] if mode == 'batch' else [FIRST, BAD, ACTION]
        args = dict(body=json.dumps(dict(references=batch)))
        call = dict(type='function', id='batch', function=dict(name='submit_references', arguments=json.dumps(args)))
        replies.append(([call], 'tool_calls'))
        final = dict(references=[SECOND, ACTION]) if mode == 'batch' else dict(revise=[8], references=[SECOND])
    replies.append((json.dumps(final), 'stop'))
    saved, receipts = run_reading(replies, resume=mode == 'resume')
    assert len(receipts) == len(replies)
    assert [r['targets'] for r in saved['references']] == [['0'], ['1'], ['0']]
    assert not saved['reference_progress']['issues']
    if mode in ('correct', 'resume'):
        feedback = json.loads(receipts[1]['request']['messages'][-1]['content'])
        assert feedback['verified'] == [6] and feedback['revisable'] == [8, 10]
        assert feedback['issues'][0]['issue'] == 'unknown_identity'
