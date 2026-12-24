"""仅验证 F 组按诊断附加材料。"""
import json

from .handover import inputs
from .test_owner_correction import feedback


def test_unique_lookup():
    from app.services.chapters.event_tools import diagnostic_query
    basis = inputs(True)
    issue = dict(position=[1, 0, 2], source=[8, 22], reasons=dict(target='本事件缺少参与者'),
                 link=dict(subject='眼镜', target='工程师', kind='所属'))
    data = dict(issues=[issue], refs={'event': [1, 0, 'event']})
    assert diagnostic_query(data, basis, [(0, 46)]) == '工程师'
    assert not diagnostic_query(data, basis, [(22, 46)])
    assert not diagnostic_query(dict(data, refs={'other': [0, 0, 'event']}), basis, [(0, 46)])
    assert not diagnostic_query(dict(data, issues=[issue, issue]), basis, [(0, 46)])
    basis.identities[0]['needs_review'] = True
    assert not diagnostic_query(data, basis, [(0, 46)])


def test_program_search():
    from .controlled import analyze
    from .test_full_path import check_expanded, search, submit, verified_edit
    from .test_handover import assert_handover
    from app.core.contracts.source_analysis import LocatedEvent

    def correct(request):
        data = feedback(request, 'submit_events')
        material = data['material']
        assert material['scope'] == [[0, 46]]
        messages = request['messages'] + [dict(role='assistant'), dict(
            role='tool', tool_call_id='owner', content=json.dumps(material['result']))]
        assert not verified_edit(dict(messages=messages[:-1]))
        return verified_edit(dict(messages=messages))

    basis = inputs(True)
    rounds = [([search('first', query='工程师', offset=40)], 'tool_calls'), (submit, 'tool_calls')]
    with analyze(basis, {}, shared=True, merge_owner=True, rounds=rounds, final_reply=correct,
                 delivery='tool_calls', candidate_requests=8, variant='F', expected_tools=3) as run:
        result = run.result['result']
        assert result['applied'] and result['goal']['complete']
        assert_handover(basis, [LocatedEvent.model_validate(e) for e in run.after['understanding']['events']])
        assert len(run.requests) == 3
        assert [item["origin"] for item in result["budget"]["reading"]] == ["agent", "program"]
        assert not any(item["new_text"] for item in result["budget"]["reading"])
        assert result['budget']['task']['used']['tools'] == 4
    control = check_expanded('E')
    before = control.result['result']
    assert before['events'] == result['events']
    assert len(control.requests) == 4
    for group, item in zip('EF', (before, result)):
        print(group, item['budget']['task']['used'])


def test_staged_cost():
    from .test_new_information import staged_information
    control, auto = [staged_information(group) for group in 'EF']
    assert len(control.requests) == len(auto.requests) == 3
    assert control.after['understanding']['events'] == auto.after['understanding']['events']
    material = feedback(auto.requests[-1], 'submit_events')['material']['result']
    assert material['status'] == '完整'
    for group, run in zip('EF', (control, auto)):
        print(group, run.result['result']['budget']['task']['used'])
