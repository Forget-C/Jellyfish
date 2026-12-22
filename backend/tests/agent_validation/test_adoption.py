"""以实际任务回执和章节重读验证采用边界。"""
from .controlled import analyze
from .test_dependencies import scene


def test_ambiguous_action():
    basis, body = scene()
    with analyze(basis, body, shared=True) as run:
        result = run.result['result']
        assert result and result['applied']
        assert result['events'] == run.after['understanding']['events']
        assert [row['action'] for row in result['events']] == ['下雨', '钟响']
        assert result['pending_events'] == [{'index': 1, 'reasons': ['他：多候选']}]


def test_omitted_and_unknown():
    from .handover import candidate, inputs

    body = candidate()
    rows = body['classifications']
    rows[0]['events'] = []
    rows[1]['events'][0]['relations'].pop()
    rows[2]['events'][0]['nature'] = '待定'
    rows[3]['events'][0]['action'] = '林渡澄清所属'
    with analyze(inputs(True), body, merge_owner=True, shared=True, prior_answer=candidate()) as run:
        events = run.after['understanding']['events']
        assert events[:3] == run.before['understanding']['events'][:3]
        assert len(events) == 4 and events[-1]['action'] == '林渡澄清所属'
        result = run.result['result']
        assert result['applied'] and result['events'] == events[3:]
        assert result['stages'][0]['complete'] and not result['goal']['complete']
        assert result['goal']['adopted_events'] == [[34, 46]]
        assert result['deferred_ranges'] == [[0, 8], [8, 22], [22, 34]]


def test_failed_refresh():
    from .handover import candidate, inputs

    for delivery in ('length', 'error'):
        with analyze(inputs(True), candidate(), delivery=delivery, shared=True, merge_owner=True,
                     rounds=[('{"残片":', 'length')] if delivery == 'length' else (),
                     prior_answer=candidate()) as run:
            assert run.result['status'] == 'failed'
            assert run.after == run.before


def test_same_excerpt_omission():
    from .handover import candidate, inputs, passage

    prior = candidate()
    source = prior['classifications'][0]
    source['events'].extend(passage(source['excerpt'], '工程师未进车间')['events'])
    with analyze(inputs(True), candidate(), shared=True, merge_owner=True, prior_answer=prior) as run:
        assert run.after['understanding']['events'] == run.before['understanding']['events']
        assert run.result['result']['deferred_ranges'] == [[0, 8]]
