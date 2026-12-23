"""三请求内分别核对查到新材料和找回原句。"""
import json
from hashlib import sha256
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute
from .test_identity_clues import lookup


def choose(request):
    feedback = request['messages'][-1]
    issues = json.loads(feedback['content']).get('correction', [])
    if not issues:
        return []
    issue, = issues
    return lookup(dict(name=issue['excerpt'], project=True, summary_index=issue['summary_index']))[0]


def correct(request):
    messages = request['messages']
    if (messages[-1]['role'] != 'tool' or messages[-1]['tool_call_id'] != messages[-2]['tool_calls'][0]['id']):
        return '{}'
    row, = json.loads(messages[-1]['content'])['results']
    source = row['project']
    note = source.get('summary', '')
    feedback = json.loads(messages[-3]['content'])
    issue, = feedback['correction']
    if (not row['positions'] or source.get('index') != issue['summary_index']
            or source['status'] != '完整' or '编号' not in note):
        return json.dumps(dict(comparisons=[]))
    first, second, _ = feedback['identities']
    same = '就是' + first['name'] in note
    different = '并非' + first['name'] in note
    if same == different:
        return json.dumps(dict(comparisons=[]))
    link = dict(left=issue['left'], right=issue['right'], unit=second['unit'], excerpt=second['excerpt'],
                basis='明示同一' if same else '明确不同', reason=note)
    return json.dumps(dict(comparisons=[link]))


@pytest.mark.parametrize('mode', ['new', 'inflight', 'counter', 'skip', 'wrong', 'repeat', 'budget', 'missing',
                                  'return-1', 'return-2', 'call-3', 'return-3', 'adopted', 'changed', 'manual', 'explanation', 'withdrawn'])
def test_inquiry(mode):
    check_inquiry(mode)


def check_inquiry(mode, *, mysql=False, handler=provider):
    assert not (BACKEND / '.env').exists()
    raw = '林渡失踪。护士值守。\n黑衣人佩戴编号九。\n编号规则见第2章。'
    note = '编号九的黑衣人就是林渡。'
    if mode == 'counter':
        note = '编号九的黑衣人并非林渡。'
    if mode == 'repeat':
        note = '黑衣人佩戴编号九。'
    people = [dict(name=name, unit=unit, excerpt=excerpt, attributes=dict(kind='person'), reason='独立行动')
              for name, unit, excerpt in [('林渡', 1, '林渡'), ('黑衣人', 2, '黑衣人佩戴编号九'), ('护士', 1, '护士')]]
    issue = dict(left=1, right=2, unit=2, excerpt='黑衣人', reason='核对编号规则', summary_index=2)
    replies = [(json.dumps(dict(identities=people, recheck=[issue])), 'stop'),
               (choose, 'tool_calls'), (correct, 'stop')]
    env = {'JELLYFISH_SOURCE_AGENT': '1'}
    if mode == 'budget':
        env['JELLYFISH_SOURCE_LIMITS'] = '{"operation":{"requests":2}}'
    if mode == 'skip':
        fake = dict(left=1, right=2, unit=2, excerpt=people[1]['excerpt'], basis='明示同一', reason='猜测')
        replies[1:] = [(json.dumps(dict(comparisons=[fake])), 'stop')]
    if mode == 'wrong':
        replies[1] = lookup(dict(name='黑衣人', project=True, summary_index=3))
    if mode == 'missing':
        def without_issue(request):
            payload = json.loads(request['messages'][-1]['content'])
            payload.pop('correction')
            return json.dumps(dict(comparisons=choose(dict(messages=[dict(content=json.dumps(payload))]))))

        replies[1:] = [(without_issue, 'stop')]
    with workload(iter(replies), worker_env=env,
                  provider_handler=handler, mysql=mysql) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.post('/api/v1/studio/chapters', json=dict(id='other', project_id='project', index=2, title='规则',
                    summary=note, raw_text='不可见正文')).raise_for_status()
        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        if mode == 'inflight':
            def change_summary(request):
                other = CHAPTER.removesuffix('/chapter') + '/other'
                version = client.get(other).raise_for_status().json()['data']['basis_version']
                client.patch(other, json=dict(summary='编号九的黑衣人并非林渡。',
                                               expected_basis_version=version)).raise_for_status()
                return correct(request)

            replies[2] = (change_summary, 'stop')
        endpoint = CHAPTER + '/analysis/tasks'
        payload = dict(request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'])
        accepted = client.post(endpoint, json=payload).raise_for_status()
        task_id = accepted.json()['data']['task_id']
        path = '/api/v1/film/tasks/' + task_id
        before = read()
        if mode == 'adopted':
            assert launch(interrupt=mode).wait(timeout=40) == 82
            applied = read()
            assert applied['understanding']['identity_reading']['complete']
            assert client.post(endpoint, json=payload).raise_for_status().json()['data']['task_id'] == task_id
            cancelled = client.post(path + '/cancel', json={}).raise_for_status().json()['data']
            assert cancelled['status'] == 'succeeded' and not cancelled['effective_immediately']
            assert read() == applied
        elif mode.startswith(('call-', 'return-')) or mode in ('changed', 'manual', 'explanation', 'withdrawn'):
            point = 'call-3' if mode in ('changed', 'manual', 'explanation', 'withdrawn') else mode
            assert launch(interrupt=point).wait(timeout=40) == 81
            assert len(receipts) == int(point[-1]) - int(point.startswith('call'))
            assert client.get(path + '/status').raise_for_status().json()['data']['status'] == 'running'
            assert read() == before
            if mode == 'explanation':
                note_edit = dict(id='note', source_version=sha256(raw.encode()).hexdigest(), policy_version=2,
                                 text='编号仅表示值班顺序。')
                client.patch(CHAPTER, json=dict(source_explanations=[note_edit],
                                                expected_basis_version=before['basis_version'])).raise_for_status()
                before = read()
                assert before['raw_text'] == raw and before['source_explanations'][0]['text'] == note_edit['text']
            if mode == 'manual':
                manual = dict(id='lin', name='林渡', excerpt='林渡', start=0, end=2, mentioned_only=False, source='manual')
                client.patch(CHAPTER, json=dict(source_identities=[manual],
                                                expected_basis_version=before['basis_version'])).raise_for_status()
                before = read()
                assert before['source_identities'][0]['id'] == 'lin'
            if mode == 'changed':
                other = CHAPTER.removesuffix('/chapter') + '/other'
                version = client.get(other).raise_for_status().json()['data']['basis_version']
                client.patch(other, json=dict(summary='编号九的黑衣人并非林渡。',
                                               expected_basis_version=version)).raise_for_status()
        if mode == 'withdrawn':
            task = execute(client, launch(interrupt='withdrawn'), accepted)
            assert task['error_code'] == 'task_access_denied', task
            assert task['task_id'] == task_id and task['status'] == 'failed'
            assert len(receipts) == 2 and read() == before
            assert sum(stage['requests'] for stage in task['usage']['stages'].values()) == 2
            assert note not in str(receipts)
            return
        task = execute(client, launch(), accepted)
        if mode in ('changed', 'manual', 'explanation'):
            assert len(receipts) == 2 and read() == before
            assert task['status'] == 'failed' and '依据' in task['error']
            assert task['result']['budget']['task']['used']['tools'] == 1
            return
        assert task['status'] == 'succeeded', task.get('error')
        saved = read()['understanding']['identity_reading']
        assert task['result']['applied'] and task['result']['identity_reading'] == saved
        budget = task['result']['budget']
        used = budget['task']['used']
        assert budget['accepted']['limits']['task']['requests'] == 3
        assert not any(budget['task']['reserved'].values())
        assert '不可见正文' not in str(receipts)
        if mode == 'budget':
            assert used['requests'] == len(receipts) == 1 and used['tools'] == 0
            assert saved['end_reason'] == 'budget_limit'
        else:
            tools = int(mode not in ('skip', 'missing'))
            assert used['requests'] == len(receipts) == 2 + tools
            assert used['tools'] == tools and used['corrections'] == saved['rounds_used'] == 1
        names = [row['name'] for row in saved['identities']]
        if mode == 'inflight':
            assert note in receipts[2]['request']['messages'][-1]['content']
            assert names == ['林渡', '黑衣人', '护士']
            assert not saved['complete'] and saved['questions']
            assert not saved.get('comparisons')
            return
        if mode in ('skip', 'wrong', 'repeat', 'budget', 'missing'):
            assert not saved['complete'] and saved['questions']
            assert names == ['林渡', '黑衣人', '护士']
            return
        assert note not in str(receipts[:2]) and note not in str(receipts[2]['request']['messages'][:-1])
        assert note in receipts[2]['request']['messages'][-1]['content']
        assert correct(dict(messages=receipts[2]['request']['messages'][:-1])) == '{}'
        assert saved['corrections'][0]['resolved'][0]['summary_index'] == 2
        assert saved['comparisons'][0]['reason'] == note
        assert names == (['林渡', '护士'] if mode != 'counter' else ['林渡', '黑衣人', '护士'])
        assert saved['complete'] and saved['end_reason'] == 'resolved'
