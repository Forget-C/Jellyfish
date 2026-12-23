"""公开章内任务、多轮真实 Agent 和只在回环监听的受控提供方。"""

import asyncio
from http.server import ThreadingHTTPServer
from threading import Thread

import pytest

from app.core.permissions import ProjectAccess
from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.agent_validation.controlled import provider
from tests.chapter_save import save_chapter
from tests.test_chapter_one_shot_tasks import chapter_task_client
from tests.test_task_admission import Policy
from tests.test_task_worker_access import drain


@pytest.mark.parametrize("change, code", [
    ("unchanged", None),
    ("revoke", "task_access_denied"),
    ("disabled", "chapter_model_changed"),
    ("limit", "chapter_budget_exhausted"),
    ("conflicting_limits", "task_limit_exceeded"),
    ("basis", "directing_output_invalid"),
    ("correction", "task_access_denied"),
])
async def test_tool_feedback_requires_another_grant(chapter_task_client, change, code, monkeypatch):
    monkeypatch.setenv("JELLYFISH_SOURCE_AGENT", "1")
    client, sessions = chapter_task_client
    receipts = []
    policy = Policy()
    loop = asyncio.get_running_loop()
    if change == "limit":
        monkeypatch.setenv("JELLYFISH_SOURCE_LIMITS", '{"operation":{"requests":1}}')

    def first(_):
        if change in {"revoke", "correction"}:
            policy.level = ProjectAccess.READ
        if change == "disabled":
            disable = client.patch('/api/v1/llm/providers/' + client.provider_id, json={"status": "disabled"})
            asyncio.run_coroutine_threadsafe(disable, loop).result(timeout=5).raise_for_status()
        if change == "basis":
            save = save_chapter(client, client.chapter_path, json={'raw_text': '林渡回家。'})
            asyncio.run_coroutine_threadsafe(save, loop).result(timeout=5).raise_for_status()
        if change == "correction":
            return '{}'

        return [dict(type='function', id='read', function=dict(name='load_source_method', arguments='{}'))]

    reply = '{"classifications":[{"excerpt":"林渡出门。","category":"剧情正文"}]}'
    cases = iter([(first, 'length' if change == 'correction' else 'tool_calls'), (reply, 'stop'), (reply, 'stop')])
    with ThreadingHTTPServer(("127.0.0.1", 0), provider(receipts, cases)) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        worker = TaskWorker(sessions, policy=policy)
        try:
            async with sessions.begin() as db:
                model_provider = await db.get(Provider, client.provider_id)
                if change == 'conflicting_limits':
                    model = await db.get(Model, client.model_id)
                    model.params = {"extra_body": {"max_output_tokens": 9000000, "max_tokens": 9000000}}
                model_provider.base_url = f"http://127.0.0.1:{server.server_port}/v1"
            saved = await save_chapter(client, client.chapter_path, json={'raw_text': '林渡出门。挥手。' if change == 'correction' else '林渡出门。'})
            assert saved.status_code == 200
            accepted = await client.post(client.chapter_path + '/analysis/tasks', json={'request_id': 'analysis'})
            assert accepted.status_code == 201, accepted.text
            path = '/api/v1/film/tasks/' + accepted.json()['data']['task_id']
            await drain(worker)
            result = (await client.get(path + '/result')).json()['data']
            if change == 'conflicting_limits':
                assert not receipts
                assert result["error_code"] == code, str(result)
                assert not sum(stage["requests"] for stage in result["usage"]["stages"].values())
                return
            assert len(receipts) == (1 if code else 2), str(result)
            assert all(row['request']['model'] == 'gpt-4o' for row in receipts)
            assert 'test-secret' not in str(receipts)
            assert '林渡出门' in str(receipts[0]['request'])
            if change == "revoke":
                assert not sum(stage.get("tools", 0) for stage in result["usage"]["stages"].values())
            if code:
                assert result['error_code'] == code, str(result)
                assert sum(stage["requests"] for stage in result["usage"]["stages"].values()) == 1
            else:
                assert receipts[1]['request']['messages'][-1]['role'] == 'tool'
                assert result['status'] == 'succeeded', str(result)
        finally:
            worker.text_pool.shutdown()
            server.shutdown()
            thread.join()
