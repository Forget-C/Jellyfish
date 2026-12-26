"""第 80 票合成反例，仅核实程序实际采用，不评定模型质量。"""
import pytest

from .controlled import analyze
from .handover import candidate, inputs, validate


@pytest.mark.parametrize("preset", [False, True])
def test_wrong_owner_adoption(preset):
    basis = inputs(preset)
    body = candidate()
    body['classifications'][1]['events'][0]['relations'][2]['target'] = '林渡'
    with analyze(basis, body, merge_owner=preset, shared=True, variant='C', candidate_requests=3) as run:
        transfer = validate(basis, run.content).events[1]
        assert transfer.relations[2].target == '林渡'
        result = run.result['result']
        assert result['applied'] and result['events'] == run.after['understanding']['events']
        if not preset:
            assert result["pending_events"][0]["index"] == 1
            assert [event["start"] for event in result["events"]] == [0, 22, 34]
            return
        # 第 80 票曾采用错误所属。旧解析仍接受该结构，正式采用须隔离交接所推断的所属。
        assert transfer.excerpt == '林渡把工程师的眼镜递给阿旧。'
        assert [link['kind'] for link in result['events'][1]['relations']] == ['持有', '持有']
        assert result['pending_relations'] == [[1, 0, 2]]
        assert not result['goal']['complete']


def test_large_output():
    import json
    from .test_output import inspect_output

    body = candidate()
    action = '工程师在车间外' * 3200
    body['classifications'][0]['events'][0]['action'] = action
    text = json.dumps(body, ensure_ascii=False)
    assert len(text.encode()) > 65536
    assert inspect_output(text, 'stop') == ('正常结束', '可解析', '结构通过')
    assert inspect_output(text[:-2], 'length') == ('截断', '不可解析', '结构未检')
    with analyze(inputs(True), body, merge_owner=True, shared=True, variant='C', candidate_requests=3) as run:
        assert json.loads(run.content) == body
        assert run.result['result']['applied']
        assert run.after['understanding']['events'][0]['action'] == action


def test_compound_delivery():
    from .structure import compound
    from .test_owner_correction import call, feedback

    pending = [[1, 0, 0], [1, 0, 1], [1, 0, 2], [3, 0, 0]]
    submit = call('submit_events', request='compound', body=compound())
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True,
                 variant='C', candidate_requests=3, rounds=[(submit, 'tool_calls')],
                 final_reply=lambda _: '{"done": true}') as run:
        receipt = feedback(run.requests[1], 'submit_events')
        assert [issue['position'] for issue in receipt['issues']] == pending
        result = run.result['result']
        assert result['pending_relations'] == pending
        assert not result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
