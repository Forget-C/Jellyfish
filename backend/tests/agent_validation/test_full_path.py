"""F637 在同一任务内按实收查证、诊断、补查，测量默认预算的停止位置。"""
import json

from .controlled import analyze
from .handover import inputs, candidate
from .test_first_read import call as search
from .test_owner_correction import call, missing_owner_ref, feedback


def submit(request):
    result = feedback(request, 'first')
    rows = result.get('matches', [])
    if (result.get('status') != '完整' or len(rows) != 1
            or (rows[0]['start'], rows[0]['end'], rows[0]['excerpt']) != (42, 45, '工程师')
            or '阿旧误以为眼镜属于林渡。林渡澄清眼镜属于工程师。' not in rows[0]['context']):
        return []
    body = candidate()
    event = body['classifications'][1]['events'][0]
    event['participants'].pop()
    event['relations'][2]['target'] = rows[0]['excerpt']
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
