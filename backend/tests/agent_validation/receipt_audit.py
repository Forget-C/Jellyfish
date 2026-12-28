"""J-01 仅适用于串行外发，按调用号将回环实收、在途占用和最终结算逐一配对。"""
from contextlib import closing, contextmanager
from hashlib import sha256
import json
import sqlite3

from tests.simplification_baseline import workload


def _calls(database):
    """画布执行中查会话，结束后查轮次。两处同时出现同一调用也应失败。"""
    calls = {}
    with closing(sqlite3.connect(database)) as db:
        db.execute('BEGIN')
        tasks = db.execute('SELECT execution_progress FROM tasks').fetchall()
        for value, in tasks:
            for key, call in (json.loads(value or '{}') or {}).get('calls', {}).items():
                assert key not in calls
                calls[key] = call
        turns = db.execute('SELECT execution_progress FROM canvas_assistant_turns').fetchall()
        turns.extend(db.execute("SELECT json_extract(pending_request, '$.execution_progress') "
                                "FROM canvas_assistant_sessions WHERE pending_request IS NOT NULL"))
        messages = db.execute("SELECT payload FROM experiment_messages WHERE role='user'").fetchall()
        for value, in turns + messages:
            state = json.loads(value or '{}') or {}
            state = state.get('_execution_progress', state)
            for key, request in state.get('requests', {}).items():
                assert not tasks and key not in calls
                call = state['calls'][key]
                assert request['operation'] == state['operation_id']
                calls[key] = {**request, **call, **call['ref']}
    return calls


@contextmanager
def audited_workload(case, *, provider_handler, **options):
    """提供方回包前从独立连接取预占。业务重读结束后再逐笔核对，无需暂停 Worker。"""
    snapshots = []

    def observe(receipts, replies):
        class Observer(provider_handler(receipts, replies)):
            def do_POST(self):
                snapshots.append(_calls(database))
                super().do_POST()
        return Observer

    with workload(case, provider_handler=observe, **options) as resources:
        _, database, receipts, _ = resources
        yield resources
        final = _calls(database)
        seen = {}
        for snapshot, receipt in zip(snapshots, receipts, strict=True):
            request = receipt.get('request', receipt)
            body = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
            assert seen.keys() <= snapshot.keys()
            assert all(snapshot[item]['settled']['requests'] == 1 for item in seen)
            key, = snapshot.keys() - seen
            seen[key] = final[key]
            pending = snapshot[key]
            assert pending['digest'] == sha256(body).hexdigest()
            assert pending['owner'] and pending['scope'] and pending['operation']
            if 'ref' in pending:
                assert pending['call_id'] == key and pending['kind'] == 'model'
                assert pending['reserved']['requests'] == 1
                assert pending['reserved']['input'] == pending['input']
                assert pending['reserved']['output'] == request['max_tokens']
            else:
                assert pending['status'] == 'reserved' and pending['input'] == len(body)
                assert pending['output'] == request['max_tokens']
            settled = final[key]
            for field in ('digest', 'operation', 'owner', 'scope'):
                assert pending[field] == settled[field]
            assert settled['status'] in ('received', 'success')
            assert settled['settled']['requests'] == 1 and not settled.get('reserved')
            response = receipt.get('response', {})
            if 'ref' not in pending:
                assert settled['settled']['input'] == len(body)
            if 'usage' in response:
                usage = response['usage']
                assert settled['settled']['input'] == usage['prompt_tokens']
                assert settled['settled']['output'] == usage['completion_tokens']
            print('J-01', key[:8], pending['operation'][:8], pending['owner'][:8],
                  pending.get('specialist'), settled['settled'])
        assert seen == final
        if options.get('isolated_images'):
            assert [call.get('specialist') for call in seen.values()] == [None, None, 'review', 'design', None]
            assert len({call['operation'] for call in seen.values()}) == 1
