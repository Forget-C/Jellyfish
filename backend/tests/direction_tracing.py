"""文字拍摄方案的实际查阅与专业核对，独立回环验收。"""
import json

from tests.agent_validation.test_shooting_recovery import CAMERA, Case, data, proposal, scope, shooting_chapter
from tests.output_tracing import receiver, attributes  # pylint: disable=unused-import


def test_direction(receiver):
    endpoint, batches = receiver
    with shooting_chapter(api_env=endpoint, worker_env=endpoint) as (client, worker, receipts, basis, replies):
        case = Case(client, worker, receipts, basis, replies.queue)
        move = dict(participant='visitor', start='门后', path='转身', end='门后')
        blocking = dict(trigger='铃响', continuity='不越门槛', moves=[move], outcome='none')
        data(case.write(0, direction=dict(statement='隐去身份', blocking=dict(turn=blocking))))
        original = case.read()['direction']

        def blocked(request):
            return json.dumps(proposal(scope(request), '门框遮挡', 'blocked', attempts='升高仍遮挡', excluded=['raise']))

        first, feedback = case.run(dict(CAMERA, suggestion='尝试升高'), blocked)
        assert feedback['scenes'][0]['requirements'] == '不可露脸'
        assert feedback['statement'] == '隐去身份' and feedback['suggestion'] == '尝试升高'
        assert first['result']['status'] == 'blocked' and case.read()['direction'] == original

        def shift(request):
            part = scope(request)
            review = dict(method='shift', item='turn', evidence=part['blocking']['turn']['continuity'], requires=[],
                          staging='仍在门后', director='保留原位', impact='避开遮挡', alternative='降低', recommendation='横移')
            camera = proposal(part, '拍背影', coordination=dict(
                gaze='门外', movement='侧移', axis='同侧', visibility='避开门框'))
            return json.dumps(dict(review=review, camera=camera))

        reviewed, evidence = case.run(dict(CAMERA, suggestion='尝试升高', coordinate_from=first['task_id']), shift)
        assert evidence['problem'] == first['result']['text'] and evidence['excluded'] == ['raise']
        assert reviewed['result']['status'] == 'candidate' and reviewed['result']['review']['director'] == '保留原位'
        assert case.read()['direction'] == original
        choice = dict(original, camera=dict(hall=dict(text=reviewed['result']['text'], video_ratio='')))
        assert case.write(1, direction=choice, direction_task_id=first['task_id']).status_code == 409
        assert case.read()['direction'] == original
        data(case.write(1, direction=choice, direction_task_id=reviewed['task_id']))
        assert case.read()['direction'] == choice
        assert len(receipts) == 5
        template = receipts[3]['request']['messages'][0]['content']
        assert all(key + '：' in template for key in ('blocking', 'direction', 'camera'))
    spans = [s for b in batches for r in b.resource_spans for group in r.scope_spans for s in group.spans]

    def execution(task):
        span, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == task['task_id']]
        related = [s for s in spans if s.trace_id == span.trace_id]
        assert any(s.name.startswith('POST ') and s.name.endswith('/direction-tasks') for s in related)
        assert len([s for s in related if s.name == 'model.invoke']) == 2
        return attributes([span], span.name)

    observed = execution(first)
    assert observed['design.profession'] == 'camera'
    assert observed['design.status'] == 'blocked'
    assert observed['design.suggestion'] == '尝试升高'
    assert observed['design.scene_requirement'] == '不可露脸'
    resolved = execution(reviewed)
    assert resolved['design.status'] == 'candidate'
    assert resolved['design.review_method'] == 'shift'
    assert resolved['design.director'] == '保留原位'
    assert resolved['design.coordinated_from'] == first['task_id']
    assert resolved['design.text'] == choice['camera']['hall']['text']
    for task, status in ((first, 409), (reviewed, 200)):
        saved, = [s for s in spans if s.name.startswith('PUT ') and
                  attributes([s], s.name).get('task.id') == task['task_id']]
        assert attributes([saved], saved.name)['http.response.status_code'] == status


def test_professional_inputs(receiver):
    endpoint, batches = receiver
    tasks = {}
    requirements = dict(creative_direction='克制', directing_requirements='隐去身份', art_requirements='冷色',
                        performance_requirements='停顿', editing_requirements='慢切', sound_requirements='铃声清晰',
                        cinematography_requirements='保持焦距')
    selections = dict(direction=dict(target='hall'), art=dict(target='hall', art_place=''), camera=CAMERA,
                      performance=dict(target='visitor', performance=True), blocking=dict(target='turn', blocking=True),
                      editing=dict(target='hall', editing=True), sound=dict(target='turn', sound=True))
    with shooting_chapter(api_env=endpoint, worker_env=endpoint) as (client, worker, receipts, basis, replies):
        for role, selection in selections.items():
            case = Case(client, worker, receipts, basis, replies.queue)
            data(case.write(0, requirements=requirements))
            before = case.read()
            suggestion = '略作停顿' if role != 'art' else '略作停顿 https://example.invalid/omit-design-marker'
            task, evidence = case.run(dict(selection, suggestion=suggestion), lambda request: json.dumps(
                proposal(scope(request), '沿用现状', 'unnecessary')))
            assert task['result']['status'] == 'unnecessary' and case.read() == before
            assert receipts[-2]['request']['messages'][0]['content'].startswith(role + '：')
            assert evidence['suggestion'] == suggestion
            expected = {key: before['requirements'][key] for key in requirements if evidence['requirements'].get(key)}
            assert expected and all(evidence['requirements'][key] == value for key, value in expected.items())
            tasks[task['task_id']] = role, expected
        assert len(receipts) == 1 + 2 * len(selections)
    assert all(b'omit-design-marker' not in batch.SerializeToString() for batch in batches)
    spans = [s for b in batches for r in b.resource_spans for group in r.scope_spans for s in group.spans]
    executions = [attributes([s], s.name) for s in spans if s.name == 'task.execute']
    for task_id, (role, expected) in tasks.items():
        row, = [item for item in executions if item['task.id'] == task_id]
        assert row.get('design.suggestion') == (None if role == 'art' else '略作停顿')
        assert row['design.profession'] == role and row['design.status'] == 'unnecessary'
        assert {key: row['design.' + key] for key in requirements if 'design.' + key in row} == expected
