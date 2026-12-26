"""章节任务通过公开 API 受理，使用隔离数据库和实际 Worker 核实外发。"""
from contextlib import closing
from hashlib import sha256
import json
import sqlite3

import pytest

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import passage
from .test_admission import PROVIDER, execute, submit
from .test_batches import call, feedback


def test_rotated_chapter_credentials():
    rotated = []
    reservations = []

    def capture(receipts, case):
        class Receiver(provider(receipts, case)):
            def do_POST(self):
                rotated.append(self.headers.get('Authorization') == 'Bearer rotated')
                with closing(sqlite3.connect(database)) as db:
                    state = json.loads(db.execute('SELECT execution_progress FROM tasks WHERE id=?',
                                                  (task_id,)).fetchone()[0])
                reservations.append([r['digest'] for r in state['calls'].values() if r['status'] == 'reserved'])
                super().do_POST()
        return Receiver

    text = '雨停了。'
    answer = dict(classifications=[passage(text, '雨停了')])
    replies = iter([(call('search_source', 'find', query='雨停'), 'tool_calls'), (json.dumps(answer), 'stop')])
    with workload(replies, provider_handler=capture) as (client, database, calls, launch):
        version = client.get(CHAPTER).json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=version)).raise_for_status()
        accepted = submit(client).raise_for_status()
        task_id = accepted.json()['data']['task_id']
        client.patch(PROVIDER, json=dict(api_key='rotated')).raise_for_status()
        result = execute(client, launch(), accepted)
        print(result['task_id'], result['status'], result['error'], len(calls))
        assert rotated == [True, True] and result['status'] == 'succeeded', result
        assert feedback(calls[1]['request'], 'find')['matches'][0]['start'] == 0
        with closing(sqlite3.connect(database)) as db:
            state = json.loads(db.execute('SELECT execution_progress FROM tasks WHERE id=?',
                                          (result['task_id'],)).fetchone()[0])
        for key in ('operation_usage', 'budget_usage'):
            usage = state['chapter'][key]
            assert (usage['requests'], usage['tools']) == (2, 1)
        for receipt, reserved, record in zip(calls, reservations, state['calls'].values(), strict=True):
            body = receipt['request']
            assert body['tools'] and body['model'] == 'gpt-4o'
            payload = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode()
            assert reserved == [record['digest']]
            assert record['digest'] == sha256(payload).hexdigest() and record['input'] == len(payload)
            assert record['output'] == body['max_tokens'] and record['status'] == 'received'


@pytest.mark.parametrize('override, reason', [
    (dict(tool_choice='none'), '工具'),
    (dict(metadata=dict(detail='附加' * 12000)), 'exhausted'),
    (dict(max_completion_tokens=65537), '额度'),
])
def test_final_chapter_request_denied(override, reason):
    from .test_admission import MODEL

    text = '雨停了。'
    answer = dict(classifications=[passage(text, '雨停了')])
    with workload(iter([(json.dumps(answer), 'stop')]), provider_handler=provider) as (client, _, calls, launch):
        version = client.get(CHAPTER).json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=version)).raise_for_status()
        client.patch(MODEL, json=dict(params=dict(extra_body=override),
                                      capability_profile=dict(max_input_tokens=65536))).raise_for_status()
        accepted = submit(client).raise_for_status()
        result = execute(client, launch(), accepted)
        print(result['task_id'], result['status'], result['error'], [c['request'].get('tool_choice') for c in calls])
        assert not calls and result['status'] == 'failed' and reason in result['error']
        assert not client.get(CHAPTER).json()['data']['source_classifications']
