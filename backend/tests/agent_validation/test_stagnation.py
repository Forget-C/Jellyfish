"""V1 同问题两次空转停止，独立问题及新增依据单独核对。"""
import pytest
from app.services.chapters.source_evidence import Exploration


def test_local_stop():
    watch = Exploration()
    a, b = (0, 12, '甲'), (12, 20, '乙')
    assert not watch.observe([a, b], 'search_source', {})
    assert not watch.observe([a, b], 'search_source', {'gains': [dict(problem=b, reason='补足出处')]})
    assert not watch.observe([a, b], 'search_source', {}, reread=True)
    assert not watch.observe([a, b], 'event_progress', {})
    assert watch.observe([a], 'event_progress', {}) == '无进展'
    assert not watch.observe([a], 'search_source', {'gains': [dict(problem=a, reason='反证')]})
    assert watch.observe([a], 'search_source', {'status': '无权访问'}) == '无权访问'


@pytest.mark.parametrize('tool,queries', [
    ('search_source', ['车间', '车间']),
    ('search_source', ['车间', '车']),
    ('event_progress', ['', '']),
    ('load_source_method', ['', '']),
])
def test_stop_worker(tool, queries):
    from .controlled import analyze
    from .handover import candidate, inputs
    from .test_batches import call

    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    # 默认三次请求下，末次进度工具无后续读取额度。在提交前单独核对重复空查。
    rounds = [] if tool in ('load_source_method', 'event_progress') else [
        (call('submit_events', 'submit', request='one', body=body), 'tool_calls')]
    first, second = [call(tool, str(i), **({'query': q} if q else {})) for i, q in enumerate(queries)]
    rounds.append((first, 'tool_calls'))
    with analyze(inputs(True), {}, merge_owner=True, shared=True, rounds=rounds,
                 delivery='tool_calls', final_reply=lambda _: second) as run:
        if tool in ('load_source_method', 'event_progress'):
            assert run.status['status'] == 'failed'
            assert '无进展' in str(run.result)
            return
        result = run.result['result']
        assert result['correction_stop'] == '无进展'
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['events'] == run.after['understanding']['events']
        assert result['budget']['task']['used']['requests'] == 3


@pytest.mark.parametrize('reverse,reason', [(False, '无进展'), (True, '判断往返')])
def test_same_judgment(reverse, reason):
    from app.services.chapters.candidate_book import CandidateBook, Ownership
    from .handover import candidate, inputs

    owner = Ownership('p', 'chapter', 'c', 't', inputs(True))
    book = CandidateBook(owner)
    body = candidate()
    event = body['classifications'][1]['events'][0]
    event['participants'].pop()
    receipt = book.submit(owner, 'first', body)
    value = event['relations'][2]
    if reverse:
        ref = next(k for k, path in receipt.refs.items() if path == (1, 0, 'relations', 2))
        receipt = book.edit(owner, 'changed', ref, dict(value, target='眼镜'))
        assert not book.repeated_problem(owner)
    ref = next(k for k, path in receipt.refs.items() if path == (1, 0, 'relations', 2))
    book.edit(owner, 'renamed', ref, value)
    assert book.repeated_problem(owner) == reason


@pytest.mark.parametrize('tool', ['search_source', 'event_progress', 'load_source_method'])
def test_idle_rounds(tool):
    watch = Exploration()
    problems = [(0, 12, '提交')]
    assert not watch.observe(problems, tool, {})
    assert not watch.observe(problems, 'search_source', {'status': '查询无效'})
    assert not watch.observe(problems, 'search_source', {'status': '查询失败'})
    assert watch.observe(problems, tool, {}) == '无进展'
