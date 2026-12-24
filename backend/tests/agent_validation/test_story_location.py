"""T17 在独立任务中检查同一提交的定位回执和重读。"""
import pytest

from app.core.contracts.source_analysis import Reading

from .controlled import analyze
from .handover import inputs, passage
from .location import BODY, END, FULL, ORDER, SOURCE, TITLE, coverage_answer
from .test_owner_correction import call, feedback


@pytest.mark.parametrize('omit', [True, False])
def test_action_coverage(omit):
    basis = inputs()
    basis.raw_text = SOURCE
    body = coverage_answer(ORDER, shared=True)
    body['classifications'][1] = passage(BODY, '门开')
    marker = dict(body['classifications'][0]['features'][0], kind='镜号', quote='镜1', detail='镜1')
    body['classifications'][0]['features'].append(marker)
    if not omit:
        body['classifications'][3] = passage(END, '门关')
    Reading.model_validate(body)
    submit = call('submit_events', request='one', body=body)
    with analyze(basis, dict(done=True), shared=True, variant='C', candidate_requests=8,
                 rounds=[(submit, 'tool_calls')], final_reply=lambda _: '{"done": true}') as run:
        result = run.result['result']
        stage, = result['stages']
        assert stage['verified_ranges'] == list(map(list, FULL))
        assert stage['outcomes']['checked'] == ([[0, 8], [9, 12]] if omit else [[0, 8], [9, 12], [22, 25]])
        assert stage['outcomes']['no_additions'] == [[13, 21]]
        assert stage['outcomes'].get('review', []) == ([[22, 25]] if omit else [])
        assert not result['goal']['remaining']
        assert result['goal']['complete'] is not omit
        assert stage.get('missing_actions', []) == ([[22, 25]] if omit else [])
        assert feedback(run.requests[1], 'submit_events')['stage'] == stage
        assert [(f['kind'], f['start'], f['end']) for f in run.after['understanding']['features']] == [
            ('镜号', 0, 2), ('拍法', 3, 5), ('时长', 6, 8)]
        assert result['events'] == run.after['understanding']['events']
        assert result['goal']['adopted_events'] == ([[9, 12]] if omit else [[9, 12], [22, 25]])


@pytest.mark.parametrize('order, issue', [
    ([TITLE, BODY, BODY, TITLE, END], 'duplicate [9,12)'),
    ([TITLE, END, TITLE, BODY], 'out_of_order [9,12)'),
    ([TITLE, TITLE, END], 'gap [9,12)'),
    (ORDER, '结构拒绝：classifications.0.unknown'),
])
def test_rejected_location(order, issue):
    basis = inputs()
    basis.raw_text = SOURCE
    body = coverage_answer(order)
    if order == ORDER:
        body['classifications'][0]['unknown'] = '无效'
    else:
        Reading.model_validate(body)
    submit = call('submit_events', request='one', body=body)
    with analyze(basis, dict(done=True), shared=True, variant='C', candidate_requests=8,
                 rounds=[(submit, 'tool_calls')], final_reply=lambda _: '{"done": true}') as run:
        assert issue in feedback(run.requests[1], 'submit_events')['blocked']
        assert run.result['status'] == 'failed'
        assert run.result['partial_result'] is None
        assert not run.result['result'].get('events') and not run.result['result'].get('applied')
        assert run.before['understanding'] is run.after['understanding'] is None


def test_explanation_needs_no_event():
    basis = inputs()
    basis.raw_text = '时长仅供参考。'
    body = dict(classifications=[dict(excerpt=basis.raw_text, category='拍摄要求')])
    submit = call('submit_events', request='one', body=body, final=True)
    with analyze(basis, {}, shared=True, variant='E', candidate_requests=8,
                 final_reply=lambda _: submit, delivery='tool_calls') as run:
        result = run.result['result']
        assert result['goal']['complete'] and result['applied']
        assert not result['events'] and not run.after['understanding'].get('events')


def test_issue80_structure_then_overlap():
    """合成三行统计和十五行重复标题，先阻断结构，再核对真实送达的位置反馈。"""
    from .test_story_delivery import deliver

    basis = inputs()
    stats = ['共3场 9秒', '共2场 6秒', '共1场 3秒']
    basis.raw_text = '\n'.join([*stats, *([TITLE] * 15)])
    order = [part for row in stats for part in [row, row[-2:]]]
    body = coverage_answer(order + [TITLE, '近景', '3秒'] * 15)
    body['classifications'][0]['unknown'] = '无效'
    run, receipt, _ = deliver(body, state='empty', basis=basis)
    assert receipt['blocked'] == '结构拒绝：classifications.0.unknown'
    assert run.result['status'] == 'failed' and run.after == run.before

    del body['classifications'][0]['unknown']
    run, receipt, _ = deliver(body, state='empty', basis=basis)
    assert 'duplicate [4,6)' in receipt['blocked']
    assert 'duplicate [24,26)' in receipt['blocked']
    assert '重复覆盖 33 处' in receipt['blocked']
    assert run.result['status'] == 'failed' and run.after == run.before


@pytest.mark.parametrize('split', [False, True])
def test_first_or_split_gap(split):
    import json

    basis = inputs()
    basis.raw_text = '门开。门关。灯灭。雨停。'
    first = [passage('门开。', '门开'), passage('门关。', '门关')]
    rounds = [('{', 'length'), (lambda _: json.dumps(dict(classifications=first)), 'stop')] if split else []
    body = dict(classifications=[*(() if split else first), passage('雨停。', '雨停')])
    with analyze(basis, body, shared=True, variant='E', candidate_requests=3, rounds=rounds) as run:
        assert 'gap [6,9)' in run.result['error']
        assert run.result['status'] == 'failed' and run.after == run.before


def test_repair_separate_gaps():
    basis = inputs()
    basis.raw_text = '门开。门关。灯灭。隔段。雨停。'
    basis.authorized = [[0, 3], [6, 9], [12, 15]]
    first = passage('门开。', '门开')
    submit = call('submit_events', request='one', body=dict(classifications=[first]))

    def repair(request):
        issue = feedback(request, 'submit_events').get('blocked')
        if issue == '原文定位拒绝：gap [6,9)、gap [12,15)':
            rows = [first, passage('灯灭。', '灯灭'), passage('雨停。', '雨停')]
            return call('submit_events', request='two', body=dict(classifications=rows))
        return call('event_progress')

    with analyze(basis, dict(done=True), shared=True, variant='C', candidate_requests=3,
                 rounds=[(submit, 'tool_calls'), (repair, 'tool_calls')],
                 final_reply=lambda _: '{"done": true}') as run:
        assert '门关' not in str(run.requests) and '隔段' not in str(run.requests)
        assert feedback(run.requests[1], 'submit_events')['blocked'] == '原文定位拒绝：gap [6,9)、gap [12,15)'
        result = run.result['result']
        assert result['goal']['complete'] and not result['goal']['remaining']
        assert result['goal']['adopted_events'] == basis.authorized
        assert result['events'] == run.after['understanding']['events']
