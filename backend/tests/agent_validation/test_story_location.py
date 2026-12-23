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
