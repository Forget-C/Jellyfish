"""独立验收划分入口、实际请求和可沿用的补分析。"""
from hashlib import sha256
import json

import pytest

from tests.agent_validation.controlled import CHAPTER
from tests.agent_validation.shooting_baseline import DIRECTING, DRAFT, SOURCE, stream_provider
from tests.agent_validation.test_admission import execute
from tests.agent_validation.test_draft_division import source_gap
from tests.chapter_scope_tracing import received
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, workload


@pytest.mark.parametrize('missing', [False, True])
def test_draft(receiver, missing):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    raw, classes = source_gap(missing)
    body = dict(stage='division', revision=0, scenes=[], source_version=sha256(raw.encode()).hexdigest())

    def answer(_):
        if missing and len(calls) == 1:
            return json.dumps(dict(classifications=[dict(start=4, category='剧情正文', excerpt=raw[4:11])]))
        if missing and len(calls) == 2:
            return 429
        return json.dumps(dict(scenes=[dict(title='雨', excerpt=raw[4:11], purpose='开场')],
                               source_notes=[dict(excerpt='勿航拍。', category='shooting')]))

    with workload(answer, endpoint, endpoint, provider_handler=stream_provider) as (client, _, calls, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=classes,
                                        expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        before = get(CHAPTER)
        worker = launch()
        task = execute(client, worker, client.post(DRAFT, json=body))
        opened = get(DRAFT)
        if missing:
            original = task
            assert opened['task_id'] == original['task_id'] and original['status'] == 'failed'
            assert opened['retry_reuses_analysis'] and not opened['candidates']
            assert not get(DRAFT.replace('/analysis?', '?'))['scenes']
            assert get(CHAPTER)['understanding'] == before['understanding']
            task = execute(client, worker, client.post(DRAFT, json=dict(body, revision=1)))
            assert get('/api/v1/film/tasks/' + original['task_id'] + '/result')['status'] == 'failed'
            opened = get(DRAFT)
            assert [c['http'] for c in calls] == [200, 429, 200]
            reading = json.loads(calls[0]['request']['messages'][-1]['content'])
            assert (reading['raw_text'], reading['segment_start']) == (raw[4:11], 4)
        assert task['status'] == 'succeeded' and opened['candidates']
        assert opened['task_id'] == task['task_id']
        assert get(CHAPTER)['source_classifications'] == before['source_classifications']
        assert len(calls) == (3 if missing else 1)
        data = json.loads(calls[-1]['request']['messages'][-1]['content'])
        assert data['script_text'] == raw
        assert [r['excerpt'] for r in data['understanding']['classifications']] == [raw[:3], raw[4:11], raw[12:]]
        if missing:
            assert json.loads(calls[1]['request']['messages'][-1]['content']) == data

    spans = received(batches)

    def trace(task_id):
        identity, = [s.trace_id for s in spans if s.name == 'task.execute'
                     and attributes([s], s.name)['task.id'] == task_id]
        return [s for s in spans if s.trace_id == identity]

    if missing:
        failed = trace(original['task_id'])
        assert attributes(failed, 'task.execute')['division.analysis'] == 'supplemented'
        reading = attributes(failed, 'chapter.read')
        assert (reading['chapter.start'], reading['chapter.end']) == (4, 11)
        assert attributes(failed, 'division.generate')['division.outcome'] == 'failed'
    spans = trace(task['task_id'])
    job = attributes(spans, 'task.execute')
    assert job['task.id'] == task['task_id'] and job['chapter.target'] == 'storyboard_division'
    if missing:
        assert job['task.retry_of_id'] == original['task_id']
    assert attributes(spans, 'division.generate')['division.outcome'] == 'returned'
    assert job['division.analysis'] == ('checkpoint' if missing else 'reused')
    assert attributes(spans, 'model.invoke')['model.protocol']
    api = 'POST /api/v1/studio/chapters/{chapter_id}/storyboard-drafts/{draft_id}/analysis'
    assert attributes(spans, api)['task.id'] == task['task_id']
    assert len({s.trace_id for s in spans if s.name in (api, 'task.execute', 'model.invoke')}) == 1


def test_workbench(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    with workload('bench', endpoint, endpoint, provider_handler=stream_provider) as (client, _, calls, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=SOURCE,
                                        expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        body = dict(request_id='bench', source_version=get(DIRECTING)['source_version'])
        task = execute(client, launch(), client.post(DIRECTING + '/division/tasks', json=body))
        assert task['status'] == 'succeeded'
        detail = get(DIRECTING + '/division/analyses/' + task['task_id'])
        assert detail['analysis']['save_relation'] == 'unsaved'
        assert len(calls) == 1
        assert json.loads(calls[0]['request']['messages'][-1]['content'])['script_text'] == SOURCE
    spans = received(batches)
    job = attributes(spans, 'task.execute')
    assert job['task.id'] == task['task_id'] and job['chapter.target'] == 'directing_chapter'
    api = 'POST /api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}/division/tasks'
    assert attributes(spans, api)['task.id'] == task['task_id']
    assert attributes(spans, 'division.generate')['division.outcome'] == 'returned'
    assert attributes(spans, 'model.invoke')['model.protocol']
    assert len({s.trace_id for s in spans if s.name in (api, 'task.execute', 'model.invoke')}) == 1
