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
        stage, = result['stages']
        assert not stage['complete'] and not result['goal']['complete']
        assert stage['missing_actions'] == [[0, 8]]
        assert not stage['remaining'] and not result['goal']['remaining']
        assert events[0]['action'] == '工程师在车间外'
        assert events[1]['relations'][-1] == candidate()['classifications'][1]['events'][0]['relations'][-1]
        assert events[2]['nature'] == '实际发生'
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


def test_provider_rejection_after_submission():
    from .handover import candidate, inputs
    from .test_owner_correction import call

    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    body['classifications'][3]['events'][0]['action'] = '林渡澄清所属'
    submit = call('submit_events', request='one', body=body)
    with analyze(inputs(True), {}, shared=True, merge_owner=True, prior_answer=candidate(), variant='C', candidate_requests=3,
                 rounds=[(submit, 'tool_calls')], final_reply=lambda _: '', delivery='error') as run:
        result = run.result['result']
        assert result and '提供方' in result['correction_stop']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['deferred_ranges'] == [[8, 22]]
        assert run.after['understanding']['events'][1] == run.before['understanding']['events'][1]
        assert run.after['understanding']['events'][3]['action'] == '林渡澄清所属'


def test_draft_truncated_after_submission():
    from uuid import uuid4

    from .handover import candidate, inputs
    from .test_owner_correction import call

    draft = str(uuid4())
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    submit = call('submit_events', request='one', body=body)
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, draft_id=draft, variant='C', candidate_requests=3,
                 rounds=[(submit, 'tool_calls')], final_reply=lambda _: '{"done": true', delivery='length') as run:
        result = run.result['result']
        assert result and result['draft_id'] == draft
        assert '截断' in result['correction_stop']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert len(result['events']) == 4 and result['goal']['adopted_events'] == []
        assert run.after == run.before


def test_background_limit_after_stage():
    from .handover import candidate, inputs
    from .test_owner_correction import call

    submit = call('submit_events', request='one', body=candidate(), final=False)
    with analyze(inputs(True), {}, shared=True, merge_owner=True, variant='E', candidate_requests=8,
                 limits={'task': {'requests': 1}}, final_reply=lambda _: submit, delivery='tool_calls') as run:
        result = run.result['result']
        assert result and result.get('applied')
        assert result['events'] == run.after['understanding']['events']
        assert len(result['events']) == 4 and not result['goal']['complete']
        assert '请求' in result['correction_stop']
