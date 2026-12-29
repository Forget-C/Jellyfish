"""真实工作台的局部修正与正式采用，回环提供方独立核对视频零调用。"""
import json

import pytest
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.threading import ThreadingInstrumentor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from app.observability import instrument_worker
from app.output_tracing import observe
from tests.directing import test_storyboard_model_planning as planning, test_storyboard_review as review
from tests.test_generation_canvas_images import image_storage  # pylint: disable=unused-import

from tests.agent_validation.controlled import BACKEND, CHAPTER, wait_for
from tests.agent_validation.storyboard_receipts import storyboard_workload
from tests.agent_validation.shooting_baseline import DIRECTING, stream_provider
from tests.output_tracing import receiver, attributes  # pylint: disable=unused-import


@pytest.mark.parametrize('rejected', [False, True])
def test_storyboard(receiver, rejected):
    endpoint, batches = receiver
    assert not (BACKEND / '.env').exists()
    first, second, third = '张三站在车旁。', '他低头看手。', '街角灯亮了。'
    original = first + second + third
    conflicts = {'issues': [{'kind': 'conflict', 'shot_ids': ['first'], 'requirements': '入场与静止冲突',
        'suggestion': '保持原地', 'repair_targets': [
            {'shot_id': 'first', 'field_id': 'narrative_role'}]}]}
    proposed = '张三从画外入场'
    corrected = '张三留在车旁，镜头切近'
    draft = {'shots': [
        {'id': 'first', 'excerpt': first, 'narrative_role': {'state': 'proposal', 'text': proposed}, 'designs': [{'id': 'continuity', 'topic': 'continuity', 'fields': {
            'before': {'state': 'fact', 'text': '站在车旁', 'excerpt': first},
            'change': {'state': 'proposal', 'text': '保持原地', 'excerpt': first}}}]},
        {'id': 'second', 'excerpt': second},
        {'id': 'third', 'excerpt': third, 'designs': [{'id': 'light', 'topic': 'lighting', 'fields': {
            'light_direction': {'state': 'proposal', 'text': '保留街角原有侧光'}}}]},
    ]}

    def reply(request):
        inputs = json.loads(request['messages'][-1]['content'])
        if 'repair_targets' in inputs:
            target = conflicts['issues'][0]['repair_targets'][0]
            edits = [dict(target, text=corrected)]
            if rejected:
                edits.append(dict(target, field_id='before', text='越界修改'))
            return json.dumps(dict(edits=edits))
        if 'recheck_shot_ids' in inputs:
            return json.dumps(dict(issues=[]))
        return json.dumps(conflicts if 'storyboard_draft' in inputs else draft)

    with storyboard_workload(reply, api_env=endpoint, worker_env=endpoint,
                             provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=original, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        scene = client.post(DIRECTING + '/sequences', json=dict(
            title='街角', position=0, source_version=get(DIRECTING)['source_version'],
            span=dict(start=0, end=len(original)))).raise_for_status().json()['data']
        path = DIRECTING + '/sequences/' + scene['id']
        tasks = path + '/storyboards'
        command = dict(request_id='direct', interactive=False, name='街角分镜', text_model_id='model', pending_modality='video',
                       basis_token=get(tasks + '/basis')['token'])
        response = client.post(tasks, json=command)
        assert response.status_code == 200, response.text
        accepted = response.json()['data']
        task = accepted['task_id']
        canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'
        initial = get(canvas)
        worker = launch()
        detail = tasks + '/' + task
        wait_for(worker, lambda: get(detail)['status'] in ('failed', 'succeeded'))
        result = get(detail)
        assert result['review_state'] == ('conflict' if rejected else 'passed'), result.get('error')
        assert len(receipts) == (3 if rejected else 4)
        assert get(canvas) == initial
        repair = result['repair_details']
        assert repair['status'] == ('rejected' if rejected else 'applied')
        assert [c['after'] for c in repair['changes']] == ([] if rejected else [corrected])
        if not rejected:
            assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['recheck_shot_ids'] == ['first', 'second']
        candidate = result['candidate']
        saved = client.put(canvas, json=dict(request_id='storyboard:' + task, expected_revision=candidate['base_revision'],
                                             document=candidate['document']))
        if rejected:
            assert saved.status_code == 409
            assert get(canvas) == initial
        else:
            saved.raise_for_status()
            document = get(canvas)['document']
            assert corrected in json.dumps(document, ensure_ascii=False)
            card = next(c for c in document['cards'] if c['type'] == 'direction.shot')
            card['narrative_role'].update(text='保持车旁站位', authorship='user', state='proposal')
            client.put(canvas, json=dict(request_id='manual', expected_revision=saved.json()['data']['revision'],
                                         document=document)).raise_for_status()
            current = get(canvas)['document']
            assert current['storyboard']['origins'][card['id']]['manually_edited']
        assert len(receipts) == (3 if rejected else 4)
    spans = [s for b in batches for r in b.resource_spans for g in r.scope_spans for s in g.spans]
    execution, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task]
    related = [s for s in spans if s.trace_id == execution.trace_id]
    assert any(s.name.startswith('POST ') and s.name.endswith('/storyboards') for s in related)
    assert len([s for s in related if s.name == 'model.invoke']) == len(receipts)
    stages = [attributes([s], s.name).get('storyboard.stage') for s in spans
              if s.trace_id == execution.trace_id and s.name == 'thread.execute']
    assert stages == ['draft', 'review', 'repair'] + ([] if rejected else ['recheck'])
    row = attributes([execution], execution.name)
    assert row['storyboard.repair'] == repair['status']
    assert row['storyboard.changes'] == len(repair['changes'])
    assert row['storyboard.review'] == 'conflict'
    assert row.get('storyboard.recheck') == (None if rejected else 'passed')

    saves = [attributes([s], s.name) for s in spans if s.name.startswith('PUT ') and 'generation-canvases' in s.name]
    assert [(r['task.id'], r['storyboard.action'], r['http.response.status_code']) for r in saves] == (
        [(task, 'apply', 409)] if rejected else [(task, 'apply', 200), (task, 'edit', 200)])


@pytest.mark.asyncio
@pytest.mark.parametrize('scenario', ['accepted_change', 'rejected_change', 'merge', 'structure'])
async def test_topology(request, tmp_path, monkeypatch, image_storage, scenario):
    sink = InMemorySpanExporter()
    provider = instrument_worker(sink)
    request.addfinalizer(HTTPXClientInstrumentor().uninstrument)
    request.addfinalizer(ThreadingInstrumentor().uninstrument)
    request.addfinalizer(provider.shutdown)
    with observe(provider):
        if scenario == 'structure':
            await review.test_structural_retry_retains_draft_and_does_not_regenerate(tmp_path, monkeypatch, 'correct')
        elif scenario == 'merge':
            await planning.test_storyboard_topology_requires_explicit_consent(tmp_path, monkeypatch, scenario)
        else:
            await planning.test_interactive_storyboard_uses_mode_specific_seconds(tmp_path, monkeypatch, image_storage, scenario)
    provider.force_flush()
    if scenario == 'structure':
        outcomes = [s.attributes.get('output.outcome') for s in sink.get_finished_spans()
                    if s.attributes.get('output.schema') == 'SceneStoryboard']
        assert 'rejected' in outcomes and outcomes[-1] == 'valid'
        return
    changes = [s.attributes['storyboard.change'] for s in sink.get_finished_spans() if s.name == 'storyboard.replan']
    assert changes == {'merge': ['merge'], 'accepted_change': ['split'], 'rejected_change': []}[scenario]


def test_chapter_generation(receiver):
    from tests.agent_validation.test_chapter_storyboard import selected_storyboards
    from tests.chapter_scope_tracing import received
    endpoint, batches = receiver
    tasks = selected_storyboards(None, endpoint=endpoint)
    spans = received(batches)
    parents = {(s.trace_id, s.span_id) for s in spans if s.name.endswith('/generate')
               and 'task.id' not in attributes([s], s.name)}
    for task in tasks.values():
        job, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task]
        assert (job.trace_id, job.parent_span_id) in parents


@pytest.mark.parametrize("enabled", [True, False])
async def test_answer_handoff(tmp_path, monkeypatch, request, enabled):
    from app import observability
    from app.services import task_service
    from tests.directing import test_api, test_interactive_storyboard as scenario

    sink = InMemorySpanExporter()
    worker_sdk = instrument_worker(sink)
    request.addfinalizer(HTTPXClientInstrumentor().uninstrument)
    request.addfinalizer(ThreadingInstrumentor().uninstrument)
    request.addfinalizer(worker_sdk.shutdown)
    providers = []
    factory = test_api.FastAPI
    worker = scenario.TaskWorker

    def api():
        app = factory()
        sdk = observability.instrument_api(app, sink)
        providers.append(sdk)
        request.addfinalizer(sdk.shutdown)
        return app

    def traced_worker(*args, **kwargs):
        instance = worker(*args, **kwargs)
        instance.tracing = worker_sdk
        return instance

    monkeypatch.setattr(test_api, "FastAPI", api)
    monkeypatch.setattr(scenario, "TaskWorker", traced_worker)
    monkeypatch.setattr(task_service, "trace_receipt", observability.trace_receipt)
    monkeypatch.setattr(task_service, "trace_decision", observability.trace_decision if enabled else None)
    await scenario.test_interactive_storyboard_answers_resume_the_same_draft(tmp_path, monkeypatch, "reject")
    for provider in providers:
        provider.force_flush()
    worker_sdk.force_flush()
    spans = sink.get_finished_spans()
    first, resumed = [s for s in spans if s.name == "task.execute"]
    assert first.parent and first.context.trace_id != resumed.context.trace_id
    assert first.attributes["task.id"] == resumed.attributes["task.id"]
    if enabled:
        answers = [s for s in spans if s.name.endswith("/answer") and "receipt.reused" in s.attributes]
        assert sorted(s.attributes["receipt.reused"] for s in answers) == [False, True]
        accepted, = [s for s in answers if not s.attributes["receipt.reused"]]
        assert resumed.parent.span_id == accepted.context.span_id
    else:
        assert resumed.parent is None
