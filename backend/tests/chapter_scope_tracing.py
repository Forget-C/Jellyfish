"""独立核对章节任务的归属与实际发送范围。"""
import json
from uuid import uuid4

import pytest

from tests.agent_validation.controlled import CHAPTER, provider
from tests.agent_validation.handover import passage
from tests.agent_validation.test_admission import execute
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, workload


def received(batches):
    return [s for b in batches for r in b.resource_spans for scope in r.scope_spans for s in scope.spans]


def test_idea(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    reply = json.dumps(dict(candidate='月落。'))
    request_id = str(uuid4())
    with workload(iter([(reply, 'stop')]), endpoint, endpoint, provider_handler=provider) as (client, _, calls, launch):
        before = client.get(CHAPTER).raise_for_status().json()['data']
        accepted = client.post('/api/v1/text/idea/tasks', json=dict(
            project_id='project', draft_id='draft', idea='星河', draft='旧稿', request_id=request_id))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded' and task['result']['candidate'] == '月落。'
        call, = calls
        assert json.loads(call['request']['messages'][-1]['content']) == dict(idea='星河', draft='旧稿', suggestion='')
        assert client.get(CHAPTER).raise_for_status().json()['data'] == before
    spans = received(batches)
    job = attributes(spans, 'task.execute')
    assert job['task.id'] == task['task_id'] and job['request.id'] == request_id
    assert job['chapter.target'] == 'chapter_idea'
    api = attributes(spans, 'POST /api/v1/text/idea/tasks')
    assert api['task.id'] == job['task.id']
    assert attributes(spans, 'model.invoke')['model.protocol']
    assert len({s.trace_id for s in spans if s.name in (
        'task.execute', 'model.invoke', 'POST /api/v1/text/idea/tasks')}) == 1


def test_candidate_and_draft(receiver):
    from tests.simplification_baseline import RESULT, TEXT

    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    source = '风停了。'
    draft_id = str(uuid4())
    replies = [RESULT, dict(classifications=[passage(source, '风停了')])]
    with workload(((json.dumps(x), 'stop') for x in replies), endpoint, endpoint,
                  provider_handler=provider) as (client, _, calls, launch):
        worker = launch()
        before = client.get(CHAPTER).raise_for_status().json()['data']
        candidate = execute(client, worker, client.post('/api/v1/text/simplification/tasks', json=dict(
            chapter_id='chapter', script_text=TEXT, request_id=str(uuid4()))))
        assert candidate['status'] == 'succeeded'
        assert candidate['result']['simplified_script_text'] == RESULT['simplified_script_text']
        draft = execute(client, worker, client.post(CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks',
                        json=dict(project_id='project', draft_id=draft_id, raw_text=source, request_id=str(uuid4()))))
        assert draft['status'] == 'succeeded' and draft['result']['draft_id'] == draft_id
        assert draft['result']['goal']['target'] == [[0, len(source)]]
        first, second = [c['request']['messages'][-1]['content'] for c in calls]
        assert TEXT in first and source not in first
        assert json.loads(second)['raw_text'] == source and TEXT not in second
        assert client.get(CHAPTER).raise_for_status().json()['data'] == before
    spans = received(batches)
    traces = {s.trace_id: attributes([s], s.name) for s in spans if s.name == 'task.execute'}
    jobs = traces.values()
    assert all(j['operation.id'] == j['task.id'] for j in jobs)
    for span in spans:
        if span.name == 'chapter.read':
            assert traces[span.trace_id]['task.id'] == draft['task_id']
        if span.name == 'model.invoke':
            model = attributes([span], span.name)
            if traces[span.trace_id]['task.id'] == draft['task_id']:
                assert TEXT not in str(model)
    assert {j['task.id']: j['chapter.target'] for j in jobs} == {
        candidate['task_id']: 'script_simplification', draft['task_id']: 'chapter_draft_analysis'}
    reading = attributes(spans, 'chapter.read')
    assert (reading['chapter.start'], reading['chapter.end']) == (0, len(source))


@pytest.mark.parametrize('resume', [False, True])
def test_selection_resume(receiver, resume):
    from tests.agent_validation.test_segment_scope import LINE, PART, SPANS, start

    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    entry = dict(passage(LINE, '离开'), mentions=[dict(excerpt='林', name='林', kind='姓名')])
    answer = json.dumps(dict(classifications=[entry, entry]))
    replies = [(answer, 'stop')] * 2 + [('{"links":[]}', 'stop')]
    with workload(iter(replies), endpoint, endpoint, provider_handler=provider) as (client, _, calls, launch):
        accepted = start(client)
        before = client.get(CHAPTER).raise_for_status().json()['data']
        if resume:
            assert launch(interrupt='source-unsent-2').wait(timeout=45) == 81
            assert len(calls) == 1 and client.get(CHAPTER).raise_for_status().json()['data'] == before
        task = execute(client, launch(), accepted)
        first, last, review = [json.loads(c['request']['messages'][-1]['content']) for c in calls]
        assert first['raw_text'] == last['raw_text'] == PART
        assert [first['segment_start'], last['segment_start']] == [a for a, _ in SPANS]
        assert '密' not in str(calls) and '前灯' not in str(last) and '后灯' not in str(first)
        assert review['review'] and 'raw_text' not in review
        assert task['status'] == 'succeeded' and task['result']['applied']
        assert task['result']['goal']['target'] == SPANS
        after = client.get(CHAPTER).raise_for_status().json()['data']
        assert after['understanding']['events'] == task['result']['events']
        assert [e['start'] for e in task['result']['events']] == [1, 6, 40011, 40016]
    spans = received(batches)
    job = attributes(spans, 'task.execute')
    assert job['chapter.target'] == 'chapter_analysis' and job['operation.id'] == task['task_id']
    readings = [attributes([s], s.name) for s in spans if s.name == 'chapter.read']
    remaining = [r for r in readings if r['chapter.reused_segments'] == int(resume)]
    assert sorted([r['chapter.start'], r['chapter.end']] for r in remaining) == SPANS[int(resume):]
    for reading in remaining:
        assert [v.int_value for v in reading['chapter.ranges'].values] == [
            reading['chapter.start'], reading['chapter.end']]
    review_trace = attributes(spans, 'chapter.review')
    assert review_trace['chapter.segments'] == 2 and review_trace['chapter.reused_segments'] == int(resume)
    assert all('密'.encode() not in batch.SerializeToString() for batch in batches)


def test_chapter_batch(receiver):
    from tests.agent_validation.test_batch_ownership import run_shared_operation
    endpoint, batches = receiver
    tasks = run_shared_operation('default', endpoint)
    spans = received(batches)
    parents = {(s.trace_id, s.span_id) for s in spans if s.name.endswith('/analysis-batches')
               and 'task.id' not in attributes([s], s.name)}
    for task in tasks:
        job, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task]
        assert (job.trace_id, job.parent_span_id) in parents
