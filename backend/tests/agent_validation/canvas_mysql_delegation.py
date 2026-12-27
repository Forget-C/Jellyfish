"""M-02. 只收紧隔离 API 配额，另一窗口在专项请求仍在途时核对公开回执。"""
from collections import deque
from functools import partial
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _application as application, _png, _tool, _windows
from tests.simplification_baseline import workload


def _application():
    from app.services.execution_limits import OPERATION_LIMITS

    limits = json.loads((Path.home() / 'limits.json').read_text())
    for key, value in limits.items():
        assert 0 < value < OPERATION_LIMITS[key]
        OPERATION_LIMITS[key] = value
    return application()


def test_last_specialist_request():
    cases = deque()
    handler = partial(provider, usage=dict(prompt_tokens=3000, completion_tokens=100, total_tokens=3100))
    with workload(iter(cases.popleft, None), provider_handler=handler, mysql=True) as (observer, _, receipts, _):
        observer.patch('/api/v1/llm/models/model', json={'capability_profile': {
            'image_inputs': {'declaration': 'supported'}, 'tool_calling': {'declaration': 'supported'},
        }}).raise_for_status()
        for resource, limit in [('requests', 2), ('output', 65_636)]:
            with TemporaryDirectory() as root:
                (Path(root) / 'limits.json').write_text(json.dumps({resource: limit}))
                with _windows(Path(root), application=__name__) as api:
                    # 调度先后独立于提交顺序。两种实收均须出现，每次独立竞争都要通过。
                    winners = set()
                    for order in (['节拍', '收尾'], ['收尾', '节拍']) * 6:
                        winners.add(_race(api, observer, receipts, cases, order, resource))
                        if len(winners) == 2:
                            break
                    assert winners == {'节拍', '收尾'}
                    if resource == 'requests':
                        for reverse in (False, True):
                            _race(api, observer, receipts, cases, ['节拍', '审看'], 'review', reverse)


def _race(api, observer, receipts, cases, order, resource, reverse=False):
    base = '/api/v1/studio'
    canvas = api.post(base + '/generation-canvases', json={'name': 's02e6-72'}).raise_for_status().json()['data']
    url = base + '/chat/sessions/canvas/' + canvas['id']
    release = Event()
    entered = Event()
    received = []
    tasks = [dict(id='beat' if task == '节拍' else 'end', role='storyboard-design', task=task) for task in order]
    files = []
    if resource == 'review':
        image = api.post(base + '/files/upload', files={'file': ('blue.png', _png('blue'), 'image/png')})
        files.append(image.raise_for_status().json()['data']['id'])
        tasks[1].update(role='footage-continuity-review', attachment_file_ids=files)
        if reverse:
            tasks.reverse()
    else:
        tasks.append(dict(id='later', role='storyboard-design', task='综合建议', depends_on=['beat']))

    def hold(request):
        content = request['messages'][-1]['content']
        if isinstance(content, list):
            assert any(item['type'] == 'image_url' for item in content)
            content = content[0]['text']
        received.append(json.loads(content)['任务'])
        entered.set()
        assert release.wait(15)
        return '建议保留远景'

    def history():
        return observer.get(url + '/snapshot').raise_for_status().json()['data']['history']

    cases.extend([_tool('delegate_canvas_tasks', tasks=tasks), (hold, 'stop')])
    body = dict(request_id='race', text='分开规划节拍和收尾', attachment_file_ids=files, review_attachment_file_ids=files, context=dict(
        draft=canvas['document'], revision=canvas['revision'], scope='canvas'))
    start = len(receipts)
    assert api.post(url + '/turns', json=body).status_code == 202
    try:
        if not entered.wait(8):
            print('history', history())
            raise AssertionError('missing specialist')
        _wait(lambda: (history()['pending_progress'] or {}).get('subtasks'))
        progress = history()['pending_progress']
        assert list(progress['active_tasks'].values()) == received
        assert progress['tool_calls'][0]['name'] == 'delegate_canvas_tasks'
        assert progress['tool_calls'][0]['state'] == 'started'
    finally:
        release.set()
    _wait(lambda: history()['turns'] or not history()['pending_progress']['streaming'])
    final = history()['pending_progress']
    assert len(receipts) == start + 2
    assert len(received) == 1
    assert receipts[-1]['request']['max_tokens'] == 65_536
    denied, = progress['subtasks']
    assert denied['status'] == 'failed' and denied['task'] != received[0]
    expected = '请求额度在途占用，已用 1，在途 1，可用 0' if resource == 'requests' else (
        '输出 Token 额度在途占用，已用 100，在途 65536，可用 0')
    if resource == 'review':
        assert received == ['审看'], denied
        assert '必要复核预留' in denied['result'] or '请求额度在途占用' in denied['result']
    else:
        assert expected in denied['result']
    results = {item['task']: item for item in final['subtasks']}
    assert results[received[0]]['result'] == '建议保留远景'
    assert results[denied['task']] == denied
    if resource == 'review':
        assert results['审看']['evidence'][0]['file_id'] == files[0]
    elif received == ['节拍']:
        assert '剩余不足' in results['综合建议']['result']
    else:
        assert results['综合建议']['status'] == 'blocked'
    assert history()['pending_progress']['subtasks'] == final['subtasks']
    print(resource, received, denied['result'])
    return received[0]
