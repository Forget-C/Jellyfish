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


def run_reading(replies, resume=False, truncated=False):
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
        if truncated:
            assert task['status'] == 'failed'
            assert not (read()['understanding'] or {}).get('references')
            return task['result']['budget'], receipts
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


def submissions(previous=()):
    from app.core.contracts.source_analysis import AnalysisInput
    from app.services.chapters.reference_candidates import ReferenceSubmissions

    inputs = AnalysisInput(raw_text=TEXT, authorized=[[0, len(TEXT)]], explanations=[], classifications=[],
                           identities=PEOPLE, decisions=[], prior={'references': list(previous)})
    return ReferenceSubmissions(inputs)


def test_checked_units_do_not_cover_omitted_references():
    result = submissions().submit(json.dumps(dict(references=[FIRST, SECOND], checked=[1])), final=True)
    assert result.reference_progress['complete']
    partial = submissions(result.references).submit(json.dumps(dict(references=[FIRST], checked=[1])), final=True)
    assert partial.references == result.references
    assert not partial.reference_progress['complete']
    assert partial.reference_progress['issues'][0]['issue'] == 'omitted'


def test_conflict_across_batches_and_withdrawal_do_not_hide_required_work():
    stage = submissions()
    stage.submit(json.dumps(dict(references=[FIRST, SECOND, ACTION])))
    problem = stage.submit(json.dumps(dict(references=[dict(SECOND, targets=['0'])])))
    assert problem.reference_progress['verified'] == [6]
    assert problem.reference_progress['revisable'] == [8, 10]
    with pytest.raises(ValueError):
        stage.submit(json.dumps(dict(revise=[8], references=[dict(SECOND, certainty='未知', targets=[])])))
    with pytest.raises(ValueError):
        stage.submit(json.dumps(dict(revise=[6], references=[FIRST])))
    withdrawn = stage.submit(json.dumps(dict(withdraw=[8], checked=[1])), final=True)
    assert not withdrawn.reference_progress['complete']
    assert [r['start'] for r in withdrawn.references] == [6]
    assert [i['issue'] for i in withdrawn.reference_progress['issues']] == ['withdrawn', 'dependency']


@pytest.mark.parametrize('reply', ['{"references":[', '{"scope":"all"}', '{"references":[],"references":[]}',
                                   '{"note":"第二个人其实是林渡"}', '{"checked":[2]}'])
def test_invalid_envelope_never_finalizes_partial_candidates(reply):
    stage = submissions()
    stage.submit(json.dumps(dict(references=[FIRST])))
    with pytest.raises(ValueError):
        stage.submit(reply, final=True)


def test_mutually_dependent_candidates_cannot_establish_each_other():
    cycle = dict(SECOND, evidence=['转身'])
    result = submissions().submit(json.dumps(dict(references=[FIRST, cycle, ACTION], checked=[1])), final=True)
    assert result.reference_progress['verified'] == [6]
    assert result.reference_progress['revisable'] == [8, 10]
    assert not result.reference_progress['complete']


def test_correction_cannot_replace_a_different_span_at_the_same_start():
    stage = submissions()
    stage.submit(json.dumps(dict(references=[FIRST, BAD])))
    with pytest.raises(ValueError):
        stage.submit(json.dumps(dict(revise=[8], references=[dict(SECOND, excerpt='他，', occurrence=1)])))


def test_truncation_preserves_only_separately_verified_progress():
    args = dict(body=json.dumps(dict(references=[FIRST])))
    call = dict(type='function', id='batch', function=dict(name='submit_references', arguments=json.dumps(args)))
    budget, receipts = run_reading([([call], 'tool_calls'), (json.dumps(dict(references=[SECOND])), 'length')],
                                   truncated=True)
    assert len(receipts) == 2 and budget['stop_reason']
    assert budget['verified']['reference_progress']['verified'] == [6]
    assert budget['unprocessed'] == [[0, len(TEXT)]]


def test_manual_decision_between_verification_and_adoption_wins():
    assert not (BACKEND / '.env').exists()
    manual = dict(start=6, end=7, excerpt='他', reason='作者指定')
    revised = [PEOPLE[0], dict(PEOPLE[1], references=[manual])]

    def confirm(request):
        assert json.loads(request['messages'][-1]['content'])['verified'] == [6]
        client.patch(CHAPTER, json=dict(source_identities=revised,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        return '{}'

    args = dict(body=json.dumps(dict(references=[FIRST], checked=[1])))
    call = dict(type='function', id='batch', function=dict(name='submit_references', arguments=json.dumps(args)))
    with workload(iter([([call], 'tool_calls'), (confirm, 'stop')]), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=TEXT, source_identities=PEOPLE,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER+'/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert len(receipts) == 2
        assert task['result']['applied'] is False
        saved = read()
        assert saved['source_identities'][1]['references'] == [manual]
        assert not (saved['understanding'] or {}).get('references')


def test_unauthorized_evidence_and_unrecognized_fields_only_block_their_targets():
    from app.core.contracts.source_analysis import AnalysisInput
    from app.services.chapters.reference_candidates import ReferenceSubmissions

    inputs = AnalysisInput(raw_text=TEXT, authorized=[[0, 9], [10, len(TEXT)]], explanations=[],
                           classifications=[], identities=PEOPLE, decisions=[])
    rows = [FIRST, dict(SECOND, target_override='0'), dict(ACTION, evidence=['他，转身'])]
    result = ReferenceSubmissions(inputs).submit(json.dumps(dict(references=rows)), final=True)
    assert result.reference_progress['verified'] == [6]
    assert [i['issue'] for i in result.reference_progress['issues']] == ['invalid_structure', 'outside_scope']


def test_later_identity_question_blocks_overlapping_candidate_and_dependent():
    stage = submissions()
    stage.submit(json.dumps(dict(references=[FIRST, SECOND, ACTION])))
    question = dict(kind='错合', counterevidence=[dict(unit=1, excerpt='林渡看周宁')],
                    impact='受助者待核对', suggestion='请作者判断')
    mention = dict(unit=1, excerpt='扶他', kind='描述', question=question)
    result = stage.submit(json.dumps(dict(mentions=[mention])), final=True)
    assert result.reference_progress['verified'] == [6]
    assert [i['issue'] for i in result.reference_progress['issues']] == ['identity_question', 'dependency']
    assert result.reference_progress['revisable'] == [10]
    with pytest.raises(ValueError):
        stage.submit(json.dumps(dict(revise=[8], references=[SECOND])))
    corrected = stage.submit(json.dumps(dict(revise=[10], references=[dict(ACTION, evidence=['林渡'])])), final=True)
    assert corrected.reference_progress['verified'] == [6, 10]
    assert corrected.reference_progress['issues'] == result.reference_progress['issues'][:1]
    assert not corrected.reference_progress['revisable']


def test_stage_needs_its_own_target_and_source():
    from app.core.contracts.source_analysis import AnalysisInput
    from app.services.chapters.reference_candidates import ReferenceSubmissions

    people = [dict(PEOPLE[0], roles=[dict(id='young', start=0, end=2),
                                    dict(id='old', start=3, end=5)]), PEOPLE[1]]
    inputs = AnalysisInput(raw_text=TEXT, authorized=[[0, len(TEXT)]], explanations=[], classifications=[],
                           identities=people, decisions=[])
    refs = [dict(FIRST, evidence=['林渡'], role_id='old'),
            dict(SECOND, evidence=['林渡'], role_id='young'),
            dict(ACTION, evidence=['林渡'], role_id='young')]
    result = ReferenceSubmissions(inputs).submit(json.dumps(dict(references=refs, checked=[1])), final=True)
    assert [r['targets'] for r in result.references] == [['0'], ['1'], ['0']]
    assert [r.get('role_id') for r in result.references] == [None, None, 'young']
    assert [(i['start'], i['issue']) for i in result.reference_progress['issues']] == [
        (6, 'unsupported_role'), (8, 'unsupported_role')]
    assert not result.reference_progress['complete']
