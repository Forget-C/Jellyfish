"""批量提取与统一整理的独立回环验收。"""
from tests.agent_validation.test_auto_organization import partial_organization
from tests.chapter_scope_tracing import received
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import


def test_partial(receiver):
    endpoint, batches = receiver
    clue, tasks, first, failed = partial_organization(endpoint)
    spans = received(batches)
    jobs = {attributes([s], s.name)['task.id']: attributes([s], s.name)
            for s in spans if s.name == 'task.execute'}
    api = {s.span_id for s in spans if s.name.endswith('/object-batch')}
    for job in spans:
        if job.name != 'task.execute' or attributes([job], job.name)['task.id'] not in (clue, first, *tasks.values()):
            continue
        assert job.parent_span_id in api
        threads = {s.span_id for s in spans if s.name == 'thread.execute' and s.parent_span_id == job.span_id}
        models = [s for s in spans if s.name == 'model.invoke' and s.parent_span_id in threads]
        assert models
        assert any(s.status.code == s.status.STATUS_CODE_ERROR for s in models) == (
            attributes([job], job.name)['task.id'] == tasks[failed])
    assert jobs[clue]['chapter.target'] == 'storyboard_clues'
    assert jobs[first]['chapter.target'] == 'storyboard_organization'
    for scene, task in tasks.items():
        assert jobs[task]['chapter.scene_id'] == scene
        assert jobs[task]['operation.id'] == jobs[first]['operation.id'] == jobs[clue]['operation.id']
    assert jobs[tasks[failed]]['chapter.target'] == 'storyboard_objects'


def test_manual_adoption(receiver):
    from tests.agent_validation.test_organization_apply import run_organization
    endpoint, batches = receiver
    task, report = run_organization(cancel=False, endpoint=endpoint)
    reasons = {item['scene']: item['reason'] for item in report['entries']}
    assert reasons['c'] in ('protected', 'expired')
    assert report['preview'] and report['reused'] == 1
    spans = received(batches)
    assert all('chapter.scene_id' not in attributes([s], s.name) for s in spans if s.name == 'task.execute')
    job, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task]
    parents = {job.span_id} | {s.span_id for s in spans if s.parent_span_id == job.span_id and s.name == 'thread.execute'}
    for name in ('organization.preview', 'organization.apply'):
        stage = attributes([s for s in spans if s.parent_span_id in parents], name)
        assert stage['organization.before'] == report['before']
    assert stage['organization.reused'] == report['reused']


def test_organization_retry(receiver):
    from tests.agent_validation.test_organization_capacity import run_capacity
    endpoint, batches = receiver
    first, child = run_capacity(13600, 3, True, endpoint)
    spans = received(batches)
    for task, route in ((first, '/object-organization'), (child, '/object-organization/{task_id}/retry')):
        job, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task]
        assert any(s.name.endswith(route) and s.span_id == job.parent_span_id and s.trace_id == job.trace_id
                   for s in spans), route


def test_single_extraction(receiver):
    from tests.agent_validation.test_shooting_clues import run_clue_delivery
    endpoint, batches = receiver
    clue, extraction = run_clue_delivery('empty', endpoint)
    spans = received(batches)
    for task in (clue, extraction):
        job, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task]
        assert any(s.name.endswith('/objects') and s.span_id == job.parent_span_id and s.trace_id == job.trace_id
                   for s in spans)
