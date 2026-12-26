"""长选段逐段授权与重读。"""
from hashlib import sha256
import json

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import passage
from .test_admission import execute

LINE = '🌙林走了。'
PART = LINE * 2
TEXT = '序' + PART + '密' * 40000 + PART + '尾'
SPANS = [[1, 11], [40011, 40021]]


def start(client):
    def read():
        return client.get(CHAPTER).raise_for_status().json()['data']

    notes = [dict(policy_version=2, source_version=sha256(TEXT.encode()).hexdigest(),
                  id=str(a), text=name, excerpt=PART, start=a, end=b)
             for (a, b), name in zip(SPANS, ('前灯', '后灯'))]
    client.patch(CHAPTER, json=dict(raw_text=TEXT, expected_basis_version=read()['basis_version'],
                                    source_explanations=notes)).raise_for_status()
    return client.post(CHAPTER + '/analysis/tasks', json=dict(
        request_id='segmented', scope='selection', basis_version=read()['basis_version'],
        spans=[dict(start=a, end=b) for a, b in SPANS])).raise_for_status()


def test_segment_selection():
    first = dict(passage(LINE, '离开'), mentions=[dict(excerpt='林', name='林', kind='姓名')])
    second = dict(first, references=[dict(excerpt='林', role='行动者', targets=[1], certainty='已确定',
                                         reason='前句指向', evidence=[dict(excerpt=LINE, occurrence=1)])])
    answer = json.dumps(dict(classifications=[first, second]))
    with workload(iter([(answer, 'stop')] * 2 + [('{"links":[]}', 'stop')]),
                  provider_handler=provider) as (client, _, calls, launch):
        task = execute(client, launch(), start(client))
        print(task['task_id'], len(calls), task['status'], task.get('error'))
        data = [json.loads(c['request']['messages'][1]['content']) for c in calls]
        assert [d['raw_text'] for d in data[:2]] == [PART, PART]
        assert [d['segment_start'] for d in data[:2]] == [1, 40011]
        assert '密' not in str(calls) and '前灯' not in str(calls[1]) and '后灯' not in str(calls[0])
        assert task['status'] == 'succeeded'
        result = task['result']
        assert [s['verified_events'] for s in result['stages']] == [[0, 1], [2, 3]]
        assert [s['target'] for s in result['stages']] == [[s] for s in SPANS]
        assert result['goal']['target'] == SPANS and result['applied']
        after = client.get(CHAPTER).raise_for_status().json()['data']
        for field in ('events', 'mentions', 'references'):
            assert result[field] == after['understanding'][field]
        assert [row['start'] for row in result['events']] == [1, 6, 40011, 40016]
        assert [row['start'] for row in result['mentions']] == [2, 7, 40012, 40017]
        assert len({m['identity_id'] for m in result['mentions']}) == 4
        for row in result['events'] + result['mentions'] + result['references']:
            assert TEXT[row['start']:row['end']] == row['excerpt']
        assert [(r['start'], r['targets'], r['evidence']) for r in result['references']] == [
            (7, ['auto-2-3'], [dict(start=1, end=6, excerpt=LINE)]),
            (40017, ['auto-40012-40013'], [dict(start=40011, end=40016, excerpt=LINE)])]


def test_segment_search_and_pending():
    from .test_batches import call, feedback

    first = passage(LINE, '离开', participants=[dict(name='林', role='行人')])
    second = passage(LINE, '走了', relations=[dict(subject='林', target='月亮', kind='其他', status='成立')])
    answer = json.dumps(dict(classifications=[first, second]))
    search = call('search_source', 'local', query='林')
    with workload(iter([(answer, 'stop'), (search, 'tool_calls'), (answer, 'stop')]),
                  provider_handler=provider) as (client, _, calls, launch):
        task = execute(client, launch(), start(client))
        print(task['task_id'], len(calls), task['status'], task.get('error'))
        assert len(calls) == 3 and '密' not in str(calls)
        matches = feedback(calls[2]['request'], 'local')['matches']
        assert [(r['start'], r['context']) for r in matches] == [(40012, PART), (40017, PART)]
        budget = task['result']['budget']
        assert budget['reading'][0]['positions'] == [[40012, 40013], [40017, 40018]]
        assert budget['delivery'][0]['received'] == 3
        for layer in ('task', 'operation'):
            used = budget[layer]['used']
            assert (used['requests'], used['tools']) == (3, 1)
        assert task['status'] == 'failed' and task['result']['review_pending']
        assert budget['unprocessed'] == []
        verified = budget['verified']
        assert [row['index'] for row in verified['pending_events']] == [0, 2]
        assert verified['pending_relations'] == [[1, 0, 0], [3, 0, 0]]
        for i, stage in enumerate(verified['stages']):
            assert stage['dependencies'] == [verified['pending_events'][i]]
            assert stage['pending_relations'] == [verified['pending_relations'][i]]
            assert stage['verified_events'] == [2 * i + 1]
            assert [gain['problem'] for gain in stage['gains']] == [
                [6 + i * 40010, 11 + i * 40010, '林', '其他', '月亮', '成立', side]
                for side in ('subject', 'target')]
            assert stage['event_sources'] == [
                dict(index=2 * i, classification=2 * i, event=0),
                dict(index=2 * i + 1, classification=2 * i + 1, event=0)]
        assert not client.get(CHAPTER).raise_for_status().json()['data']['source_classifications']


def test_scoped_material_and_endpoints():
    import pytest
    from app.core.contracts.source_analysis import AnalysisInput, AnalysisResult
    from app.services.chapters.analysis_segments import merge_segment, segment_input, source_plan
    from app.services.chapters.candidate_book import CandidateBook, Ownership
    from app.services.chapters.source_evidence import Evidence
    from app.services.directing.task_budget import source_limits

    text = '序🌙林持灯。密🌙林持灯。尾'
    spans = [[1, 6], [7, 12]]
    basis = AnalysisInput(raw_text=text, authorized=spans, decisions=[], classifications=[], explanations=[],
                          identities=[dict(id=str(i), name=text[i], start=i, end=i+1, excerpt=text[i])
                                      for i in (2, 4, 6, 8, 10)])
    plan = source_plan(text, spans, 16, 100, 50, source_limits('{}'), False)
    assert plan['segments'] == spans and plan['requests'] == 3 and not plan['shortfalls']
    combined = AnalysisResult(classifications=[])
    for a, b in spans:
        scoped = segment_input(basis, a-1, b+1)
        assert scoped.authorized == [[a, b]] and scoped.raw_text.strip() == '🌙林持灯。'
        assert [row['start'] for row in scoped.identities] == [a+1, a+3]
        assert not Evidence(scoped).query('密').get('matches')
        owner = Ownership('project', 'chapter', 'chapter', 'task', scoped)
        book = CandidateBook(owner, window=(a, b))
        item = passage('🌙林持灯。', '持灯', participants=[dict(name='灯', role='物品'), dict(name='林', role='持有者')],
                       relations=[dict(subject='林', target='灯', kind='持有', status='成立')])
        book.submit(owner, 'submit', dict(classifications=[item]))
        merge_segment(combined, book.eligible(owner))
    assert [(e.start, e.end, e.relations[0].subject, e.relations[0].target)
            for e in combined.events] == [(1, 6, '林', '灯'), (7, 12, '林', '灯')]
    with pytest.raises(ValueError):
        segment_input(basis, 6, 7)
