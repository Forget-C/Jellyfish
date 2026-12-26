"""正式章未指定实验组也按问题合并查证轮次。"""
from .controlled import analyze
from .handover import candidate, inputs
from .test_batches import call


def test_default_stagnation():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    rounds = [(call('submit_events', 'submit', request='one', body=body), 'tool_calls'),
              (call('search_source', 'first', query='车间'), 'tool_calls')]
    with analyze(inputs(True), {}, merge_owner=True, shared=True, rounds=rounds,
                 delivery='tool_calls', final_reply=lambda _: call('search_source', 'again', query='车间')) as run:
        result = run.result['result']
        assert result['correction_stop'] == '无进展'
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['events'] == run.after['understanding']['events']
        assert result['budget']['task']['used']['requests'] == 3


def test_only_fresh_related_evidence_reopens_a_stopped_question():
    from app.services.chapters.source_evidence import Exploration

    watch = Exploration()
    owner = (8, 22, '眼镜', '所属', '工程师', '成立', 'target')
    query = dict(problem=owner, reason='补足出处', range=[11, 14])
    assert not watch.observe([owner], 'search_source', {})
    assert watch.observe([owner], 'search_source', {}) == '无进展'
    assert not watch.observe([owner], 'search_source', dict(gains=[query]))
    assert not watch.observe([owner], 'search_source', dict(gains=[dict(query, reference='new')]))
    assert watch.observe([owner], 'search_source', {}) == '无进展'
    assert watch.observe([owner], 'search_source', dict(gains=[query])) == '无进展'


def test_restored_round_keeps_misses_separate_and_requires_an_alternative():
    from app.services.chapters.source_evidence import Exploration

    watch = Exploration('source-1')
    a, b = (0, 8, '工程师'), (8, 22, '眼镜')
    assert not watch.observe([a, b], 'search_source', {})
    assert not watch.observe([a, b], 'search_source', dict(gains=[dict(problem=b, reason='补足出处', range=[15, 17])]))
    restored = Exploration('source-1', watch.snapshot())
    assert restored.observe([a], 'search_source', {}) == '无进展'
    assert not restored.observe([b], 'search_source', {}, reread=True)
    assert restored.observe([b], 'search_source', {}, alternative=False) == '无进展'
    assert restored.observe([b], 'search_source', {}, reread=True) == '无进展'
    assert restored.observe([a], 'search_source', dict(gains=[dict(problem=a, reason='反证', range=[0, 3])]),
                            terminal=True) == '已终结'
    assert restored.observe([a], 'search_source', {}) == '无进展'


def test_same_round_queries_and_takeover_do_not_consume_two_attempts():
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    searches = call('search_source', 'a', query='车间') + call('search_source', 'b', query='门牌')
    rounds = [(call('submit_events', 'submit', request='one', body=body), 'tool_calls'),
              (searches, 'tool_calls')]
    with analyze(inputs(True), {}, merge_owner=True, shared=True, rounds=rounds, interrupt='call-3',
                 delivery='tool_calls', final_reply=lambda _: call('search_source', 'c', query='门牌')) as run:
        result = run.result['result']
        assert result['correction_stop'] == '无进展'
        assert result['pending_relations'] == [[1, 0, 2]]
        assert result['events'] == run.after['understanding']['events']
        assert result['budget']['task']['used']['tools'] == 4
        assert len(run.requests) == 3


def test_swapped_unresolved_links_are_the_same_judgment():
    from app.services.chapters.candidate_book import CandidateBook, Ownership

    owner = Ownership('p', 'chapter', 'c', 't', inputs(True))
    book = CandidateBook(owner)
    body = candidate()
    event = body['classifications'][1]['events'][0]
    event['participants'].pop(2)
    receipt = book.submit(owner, 'first', body)
    refs = {path: key for key, path in receipt.refs.items()}
    book.edit(owner, 'change', refs[1, 0, 'relations', 0], event['relations'][1])
    book.edit(owner, 'swap', refs[1, 0, 'relations', 1], event['relations'][0])
    assert book.repeated_problem(owner) == '判断往返'


def test_same_literal_at_a_new_verified_position_is_fresh_after_restore():
    from app.services.chapters.source_evidence import Evidence

    question = (0, 46, '工程师', '全文出处')
    basis = inputs(True)

    def questions():
        return [(question, '工程师', '补足出处')]

    evidence = Evidence(basis, questions=questions)
    first = evidence.query('工程师在')
    assert [gain['range'] for gain in first['gains']] == [[0, 3]]
    restored = Evidence(basis, questions=questions)
    restored.restore(first)
    assert restored.query('工程师在车间')['gains'] == []
    assert [gain['range'] for gain in restored.query('工程师的')['gains']] == [[11, 14]]
