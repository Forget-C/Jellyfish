"""独立对照在线 Reading 拒绝与事后复核。"""
import json

import pytest
from pydantic import ValidationError

from app.core.contracts.source_analysis import AnalysisInput, Reading
from tests.agent_validation.controlled import analyze
from tests.agent_validation.handover import candidate, inputs
from tests.agent_validation.location import DUPLICATE, ORDER, SOURCE, coverage_answer
from tests.agent_validation.structure import compound, problems
from tests.chapter_scope_tracing import received
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import


def observed(receiver, basis, answer, **options):
    endpoint, batches = receiver
    with analyze(basis, answer, worker_env=endpoint, **options) as run:
        assert run.finish == 'stop' and json.loads(run.content) == answer
        request, = run.requests
    spans = received(batches)
    trace_id, = [s.trace_id for s in spans if s.name == 'task.execute'
                 and attributes([s], s.name)['task.id'] == run.result['task_id']]
    spans = [s for s in spans if s.trace_id == trace_id]
    assert attributes(spans, 'POST')['http.response.status_code'] == 200
    model = attributes(spans, 'model.invoke')
    assert model['input.omitted'] and json.loads(request['messages'][-1]['content']) == run.payload
    assert model['gen_ai.response.finish_reasons'].values[0].string_value == 'stop'
    return run, spans


@pytest.mark.parametrize('existing', [False, True])
def test_structure(receiver, existing):
    answer = compound()
    if existing:
        answer['classifications'][1]['references_note'] = '保留受限说明 private-marker'
    run, spans = observed(receiver, inputs(existing), answer, merge_owner=existing,
                          prior_answer=candidate() if existing else None)
    assert run.result['error_code'] == 'directing_output_invalid'
    assert run.result['status'] == 'failed'
    for result in (run.result['result'], run.result['partial_result']):
        if result:
            assert not result.get('applied') and not result.get('events') and not result.get('classifications')
    assert bool(run.before['manual_decisions']) == existing
    for key in ('manual_decisions', 'understanding', 'understanding_unsaved', 'source_classifications'):
        assert run.after[key] == run.before[key]
    with pytest.raises(ValidationError) as rejected:
        Reading.model_validate_json(run.content)
    check = attributes(spans, 'output.validate')
    assert check['output.schema'] == ('EventReading' if existing else 'Reading')
    assert check['output.outcome'] == 'rejected'
    assert 'chapter.location' not in attributes(spans, 'chapter.read')
    if existing:
        assert check['output.location'] == 'classifications.1.references_note'
        assert check['output.errors'] == 1
        assert 'private-marker' not in str(receiver[1])
        return
    assert check['output.errors'] == rejected.value.error_count()
    assert check['input.value'] == run.payload['raw_text']
    errors = json.loads(check['output.value'])
    assert [item['location'] for item in errors] == [
        'classifications.1.events.0', 'classifications.1.references_note', 'classifications.3.events.0']
    assert errors[1]['reason'] == 'extra_forbidden'
    assert errors[0]['subjects'] == ['递出者甲', '阿旧', '物品乙']
    assert errors[0]['targets'] == ['眼镜', '物品乙', '所有者丙']
    assert errors[0]['participants'] == ['林渡', '阿旧', '眼镜', '工程师']
    assert errors[2]['participants'] == ['眼镜'] and errors[2]['targets'] == ['工程师']
    assert check['output.location'] == errors[0]['location'] and check['output.reason'] == 'value_error'
    assert problems(json.loads(run.content)) == {
        (1, 0, 0): ('来源缺失',), (1, 0, 1): ('目标缺失',),
        (1, 0, 2): ('来源缺失', '目标缺失'), (3, 0, 0): ('目标缺失',),
    }


@pytest.mark.parametrize('duplicate', [True, False])
def test_location(receiver, duplicate):
    basis = AnalysisInput(raw_text=SOURCE, identities=[], classifications=[], explanations=[], decisions=[])
    run, spans = observed(receiver, basis, coverage_answer(DUPLICATE if duplicate else ORDER))
    Reading.model_validate_json(run.content)
    assert attributes(spans, 'output.validate')['output.outcome'] == 'valid'
    read = attributes(spans, 'chapter.read')
    if duplicate:
        assert run.result['error_code'] == 'directing_output_invalid'
        assert run.after['understanding'] is None
        assert read['chapter.location'] == 'gap'
        assert read['chapter.passage'] == 1 and read['chapter.cursor'] == 8
    else:
        assert run.result['result']['applied'] and run.after['understanding']['analyzed']
        assert read['chapter.location'] == 'complete'


def test_existing_layout_note(receiver):
    """同一返回在候选簿中先拆出关系和纯排版说明，再验证正文。"""
    run, spans = observed(receiver, inputs(True), compound(), merge_owner=True, prior_answer=candidate())
    assert run.result['status'] == 'succeeded' and run.result['result']['applied']
    assert run.before['manual_decisions'] == run.after['manual_decisions']
    assert run.before['understanding'] == run.after['understanding']
    with pytest.raises(ValidationError):
        Reading.model_validate_json(run.content)
    checks = [attributes([s], s.name) for s in spans if s.name == 'output.validate']
    assert any(item['output.schema'] == 'EventReading' and item['output.outcome'] == 'valid' for item in checks)
