"""在原任务内由实际缺端回执驱动一次局部修正。"""
import json

from app.core.contracts.source_analysis import LocatedEvent

from .controlled import analyze
from .handover import candidate, inputs
from .test_handover import assert_handover


def call(name, **args):
    return [dict(type='function', id=name, function=dict(name=name, arguments=json.dumps(args, ensure_ascii=False)))]


def feedback(request, name):
    row = request['messages'][-1]
    if row.get('role') == 'tool' and row.get('tool_call_id') == name:
        return json.loads(row['content'])
    return {}


def missing_owner_ref(request):
    receipt = feedback(request, 'submit_events')
    print('实收问题', receipt.get('issues'))
    for issue in receipt.get('issues', []):
        if (issue['position'] == [1, 0, 2] and issue['source'] == [8, 22]
                and issue['reasons'] == {'target': '本事件缺少参与者'}
                and issue['link']['target'] == '工程师' and issue['link']['subject'] == '眼镜'
                and issue['link']['kind'] == '所属'
                and json.loads(request['messages'][1]['content'])['raw_text'][8:22] == '林渡把工程师的眼镜递给阿旧。'):
            for ref, path in receipt['refs'].items():
                if path == [1, 0, 'event']:
                    return ref
    return None


def repair(request, **options):
    if ref := missing_owner_ref(request):
        return call('edit_event', request='owner', ref=ref, add='participants',
                    value=dict(role='所有者', name='工程师'), **options)
    return []


def finish(request):
    receipt = feedback(request, 'edit_event')
    changed = [receipt['refs'][ref] for ref in receipt.get('changed', [])]
    if (receipt.get('complete') and not receipt['pending']
            and changed == [[1, 0, 'participants', 3], [1, 0, 'relations', 2]]):
        return json.dumps(dict(done=True))
    return '{}'


def run_repair(interrupt=None, change_source=False):
    basis = inputs(True)
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    received = []

    def respond(request):
        received.append(request)
        # 此组显式保留回执复核，覆盖第三次请求前后的接管。
        return repair(request, final=False)

    rounds = [(call('submit_events', request='first', body=body), 'tool_calls'), (respond, 'tool_calls')]
    with analyze(basis, dict(done=True), merge_owner=True, shared=True, rounds=rounds, final_reply=finish, interrupt=interrupt,
                 limits={"task": {"corrections": 1}}, change_source=change_source) as run:
        if change_source:
            assert run.result['status'] == 'failed' and '依据' in run.result['error']
            assert not (run.after['understanding'] or {}).get('analyzed')
            return
        result = run.result['result']
        assert result['applied'] and result['events'] == run.after['understanding']['events']
        assert_handover(basis, [LocatedEvent.model_validate(event) for event in result['events']])
        assert not any(result.get(k) for k in ('pending_events', 'pending_relations', 'deferred_ranges'))
        budget = result['budget']
        for scope in ('task', 'operation'):
            used = budget[scope]['used']
            assert (used['requests'], used['tools'], used['corrections']) == (3, 2, 1)
        assert budget['stages']['semantic']['corrections'] == 1

    # 以提供方同一实收输入为对照，只移除反馈或改变诊断对象。
    messages = received[0]['messages']
    assert not repair(dict(messages=messages[:-1]))
    wrong = json.loads(messages[-1]['content'])
    wrong['issues'][0]['link']['target'] = '林渡'
    assert not repair(dict(messages=[*messages[:-1], dict(messages[-1], content=json.dumps(wrong))]))

    return result['events']


def test_repair():
    expected = run_repair()
    assert run_repair('call-2') == expected
    assert run_repair('return-2') == expected
    assert run_repair('call-3') == expected
    assert run_repair('return-3') == expected


def test_changed_basis_after_edit():
    run_repair('call-3', change_source=True)
