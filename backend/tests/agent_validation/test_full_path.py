"""F637 在同一任务内按实收查证、诊断、补查，测量默认预算的停止位置。"""
import json

from app.core.contracts.source_analysis import LocatedEvent
from .test_handover import assert_handover

from .controlled import analyze
from .handover import inputs, candidate
from .test_first_read import call as search
from .test_owner_correction import call, missing_owner_ref, feedback, repair, finish


def first_owner(request):
    result = feedback(request, 'first')
    rows = result.get('matches', [])
    if (result.get('status') != '完整' or len(rows) != 1
            or (rows[0]['start'], rows[0]['end'], rows[0]['excerpt']) != (42, 45, '工程师')
            or '阿旧误以为眼镜属于林渡。林渡澄清眼镜属于工程师。' not in rows[0]['context']):
        return None
    return rows[0]['excerpt']


def submit(request):
    owner = first_owner(request)
    if not owner:
        return []
    body = candidate()
    event = body['classifications'][1]['events'][0]
    event['participants'].pop()
    event['relations'][2]['target'] = owner
    return call('submit_events', request='initial', body=body)


def expand(request):
    if missing_owner_ref(request):
        return [search('owner', query='工程师')]
    return []


def test_full_path():
    def first(request):
        result = submit(request)
        assert result
        assert not submit(dict(messages=request['messages'][:-1]))
        wrong = feedback(request, 'first')
        wrong['matches'][0]['excerpt'] = '林渡'
        assert not submit(dict(messages=[dict(role='tool', tool_call_id='first', content=json.dumps(wrong))]))
        return result

    rounds = [([search('first', query='工程师', offset=40)], 'tool_calls'), (first, 'tool_calls')]
    with analyze(inputs(True), {}, shared=True, merge_owner=True, rounds=rounds,
                 final_reply=expand, delivery='tool_calls') as run:
        assert run.result['status'] == 'failed'
        budget = run.result['result']['budget']
        assert budget['task']['used']['tools'] == 3
        assert budget['unprocessed'] == [[0, 46]]
        assert not (run.after['understanding'] or {}).get('analyzed')
        assert budget['stop_reason'] == '任务模型请求次数已达上限'
        assert budget['search_results'] == ['完整', '完整']
        assert budget['search_ranges'] == [
            dict(matches=[[42, 45]], reused=[]),
            dict(matches=[[0, 3], [11, 14]], reused=[[42, 45]]),
        ]
        for scope, limits in [('task', (3, 16, 2, 180, 1048576, 65536)),
                              ('operation', (144, 32, 12, 1800, 8388608, 1048576))]:
            keys = ('requests', 'tools', 'corrections', 'seconds', 'input', 'output')
            assert budget[scope]['limits'] == dict(zip(keys, limits))
            assert tuple(budget[scope]['used'][key] for key in keys[:3]) == (3, 3, 1)
            assert all(budget[scope]['remaining'][key] > 0 for key in keys[1:])
        assert budget['task']['remaining']['requests'] == 0


def test_expanded():
    check_expanded("")


def check_expanded(variant, interrupt=None, *, cap=8):
    edit_last = variant == "E" or cap == 4

    rounds = [([search('first', query='工程师', offset=40)], 'tool_calls'),
              (submit, 'tool_calls'), (expand, 'tool_calls')]
    if not edit_last:
        rounds.append((verified_edit, 'tool_calls'))
    basis = inputs(True)
    with analyze(basis, dict(done=True), shared=True, merge_owner=True, rounds=rounds,
                 final_reply=verified_edit if edit_last else finish,
                 delivery="tool_calls" if edit_last else "stop", candidate_requests=cap, variant=variant, interrupt=interrupt) as run:
        result = run.result['result']
        assert result['applied'] and result['events'] == run.after['understanding']['events']
        assert_handover(basis, [LocatedEvent.model_validate(e) for e in result['events']])
        budget = result['budget']
        assert budget['search_results'] == ['完整', '完整']
        assert budget['stop_reason'] is None
        assert ('计划预留' in run.first_system) == bool(variant)
        assert budget['accepted']['limits']['task']['requests'] == budget['task']['limits']['requests'] == cap
        for scope in ('task', 'operation'):
            used = budget[scope]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (len(run.requests), 4, 1)
        assert result["goal"]["complete"]
        assert result["goal"]["adopted_events"] == [[0, 8], [8, 22], [22, 34], [34, 46]]
        assert not result.get("pending_relations")

    request = run.requests[3]
    messages = request['messages']
    assert not verified_edit(dict(messages=messages[:-1]))
    wrong = feedback(request, 'owner')
    wrong['references'] = ['foreign']
    assert not verified_edit(dict(messages=[*messages[:-1], dict(messages[-1], content=json.dumps(wrong))]))
    return run


def verified_search(request):
    messages = request['messages']
    result = feedback(request, 'owner')
    print('补查', result)
    first = feedback(dict(messages=messages[:-4]), 'first')
    if verified_matches(first, result):
        return dict(messages=messages[:-2])
    return None


def verified_matches(first, result):
    return (first.get('matches') and result.get('status') == '完整'
            and [(m['start'], m['end'], m['excerpt']) for m in result['matches']]
            == [(0, 3, '工程师'), (11, 14, '工程师')]
            and all(m.get('reference') and '工程师的眼镜递给阿旧' in m.get('context', '') for m in result['matches'])
            and result.get('references') == [first['matches'][0]['reference']])


def verified_edit(request):
    if diagnostic := verified_search(request):
        return repair(diagnostic)
    return []


def test_optimized():
    control = check_expanded("C")
    optimized = check_expanded("E")
    assert control.result["result"]["events"] == optimized.result["result"]["events"]
    assert len(control.requests) == len(optimized.requests) + 1
    for group, run in zip("CE", (control, optimized)):
        repeated = dict(source=0, tools=0, feedback=0)
        seen = set()
        for request in run.requests:
            parts = [("tools", request["tools"])]
            parts.extend(("source" if msg["role"] == "user" else "feedback", msg)
                         for msg in request["messages"] if msg["role"] in ("user", "tool"))
            for kind, value in parts:
                data = json.dumps(value, ensure_ascii=False, sort_keys=True).encode()
                if data in seen:
                    repeated[kind] += len(data)
                seen.add(data)
        print(group, "实收", len(run.requests), "重复 JSON 字节", repeated,
              "遗漏、误停、人工干预均为 0")


def test_resume_handover():
    expected = check_expanded('').result['result']['events']
    for point in ('call-1', 'call-2', 'call-3', 'call-4', 'return-4', 'call-5', 'adopted'):
        run = check_expanded('', point)
        assert len(run.requests) == 5, point
        result = run.result['result']
        assert result['events'] == expected, point
        assert not any(result.get(k) for k in ('pending_events', 'pending_relations', 'deferred_ranges'))


def test_c_boundary():
    # 四次时末次工具写入可直接采用，五次及以上沿用原协议确认结束。
    for cap, received in ((4, 4), (5, 5), (6, 5)):
        run = check_expanded('C', cap=cap)
        assert len(run.requests) == received
        assert run.result['result']['budget']['task']['remaining']['requests'] == cap - received
