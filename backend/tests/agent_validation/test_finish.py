"""S02c 仅在复核通过后省略确认。"""
from app.services.chapters.candidate_book import CandidateBook, Ownership

from .handover import candidate, inputs


def test_intent():
    owner = Ownership('p', 'chapter', 'c', 'task', inputs(True))
    owner.basis.identities[0]['aliases'] = [dict(start=11, end=14, excerpt='工程师')]
    body = candidate()
    book = CandidateBook(owner)
    receipt = book.submit(owner, 'one', body)
    assert receipt.can_finish(True)
    assert receipt.can_finish(None)
    assert not receipt.can_finish(False)
    first = CandidateBook(owner, window=(0, 8)).submit(
        owner, 'first', dict(classifications=body['classifications'][:1]))
    assert not first.can_finish(True)
    body['classifications'][1]['events'][0]['participants'].pop()
    assert not CandidateBook(owner).submit(owner, 'missing', body).can_finish(True)


def test_direct():
    from .controlled import analyze
    from .test_owner_correction import call

    for intent in ({'final': True}, {}):
        def submit(request, args=intent):
            assert 'final' in request['messages'][0]['content']
            return call('submit_events', request='one', body=candidate(), **args)

        with analyze(inputs(True), {}, shared=True, merge_owner=True,
                     final_reply=submit, delivery='tool_calls') as run:
            result = run.result['result']
            assert result['goal']['complete']
            assert result['events'] == run.after['understanding']['events']
            assert result['budget']['task']['used']['requests'] == 1


def test_truncated():
    check_truncated(True)
    check_truncated(False)


def check_truncated(missing):
    from .controlled import analyze
    from .test_owner_correction import call

    body = candidate()
    if missing:
        body['classifications'][1]['events'][0]['participants'].pop()
    submit = call('submit_events', request='one', body=body, final=missing)
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True,
                 rounds=[(submit, 'tool_calls')], delivery='length',
                 final_reply=lambda _: '{"done": true') as run:
        result = run.result['result']
        assert not result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        assert result.get('pending_relations', []) == ([[1, 0, 2]] if missing else [])
        assert len(result['events']) == 4 and len(run.requests) == 2
        assert '截断' in result['correction_stop']


def test_stage_needs_judgment():
    from .controlled import analyze
    from .test_owner_correction import call

    submit = call('submit_events', request='one', body=candidate(), final=False)
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True,
                 rounds=[(submit, 'tool_calls')],
                 final_reply=lambda _: '{"done": true}', delivery='stop') as run:
        result = run.result['result']
        assert result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        assert result['budget']['task']['used']['requests'] == 2


def test_open_judgment():
    from .test_dependencies import scene

    basis, body = scene()
    owner = Ownership('p', 'chapter', 'c', 'task', basis)
    receipt = CandidateBook(owner).submit(owner, 'one', body)
    assert receipt.report.complete
    assert not receipt.can_finish(True)
    assert not receipt.can_finish(None)

    basis = inputs()
    basis.raw_text = '他没说姓名。'
    owner = Ownership('p', 'chapter', 'c', 'task', basis)
    body = dict(classifications=[dict(excerpt=basis.raw_text, category='剧情正文')])
    receipt = CandidateBook(owner).submit(owner, 'one', body)
    assert receipt.stage['complete']
    assert not receipt.can_finish(None)


def test_error_after_stage():
    from .controlled import analyze
    from .test_owner_correction import call

    stage = call('submit_events', request='first', body=candidate(), final=False)
    invalid = call('edit_event', request='next', ref='foreign', add='participants',
                   value=dict(role='所有者', name='工程师'), final=True)
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True,
                 expected_tools=1, rounds=[(stage, 'tool_calls'), (invalid, 'tool_calls')],
                 final_reply=lambda _: '{"done": true}') as run:
        assert len(run.requests) == 3
        assert '引用不可用' in run.requests[-1]['messages'][-1]['content']
