"""F722 回环计量及拆分核验。只从实收还原各次专业输入与提议。"""
import json
from collections import Counter


def summary(route, receipts, task, elapsed, limit):
    if route is None:
        return
    usage = task['usage']['plan']
    assert len(receipts) == usage['requests'] == 2 * usage['tools'] <= limit
    assert usage['corrections'] == 0
    assert all(row['http'] == 200 for row in receipts)
    # 跨请求逐条比较完整消息，重复传输一次计一次。输出按完整答复计。
    inputs = Counter(json.dumps(msg, sort_keys=True, ensure_ascii=False)
                     for row in receipts for msg in row['request']['messages'])
    outputs = Counter(row['response']['choices'][0]['message'].get('content')
                      for row in receipts if row['response']['choices'][0]['finish_reason'] == 'stop')
    print('F722', route, task['task_id'][:8], usage, round(elapsed * 1000),
          '重复消息/答复', sum(inputs.values()) - len(inputs), sum(outputs.values()) - len(outputs), flush=True)


def split_parts(rows, result, roles):
    scopes, proposals = {}, {}
    assert len(rows) == len(roles) * 2
    for first, second in zip(rows[::2], rows[1::2], strict=True):
        call, = first['response']['choices'][0]['message']['tool_calls']
        assert call['function'] == dict(name='read_direction_scope', arguments='{}')
        feedback = second['request']['messages'][-1]
        assert feedback['role'] == 'tool' and feedback['tool_call_id'] == call['id']
        scope = json.loads(feedback['content'])
        instruction = first['request']['messages'][0]['content']
        role, = [key for key in ('art', 'camera', 'sound', 'performance', 'blocking', 'editing', 'objects', 'direction')
                 if key + '：' in instruction]
        assert role in scope and role not in scopes
        if role == 'camera' and 'art' in roles:
            assert scope['candidate']['art'] == result['parts']['art']
        scopes[role] = scope
        proposals[role] = json.loads(second['response']['choices'][0]['message']['content'])
    assert scopes.keys() == result['parts'].keys() == roles
    return scopes, proposals
