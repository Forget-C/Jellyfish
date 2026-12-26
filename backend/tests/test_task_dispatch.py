"""公开章内任务、多轮真实 Agent 和只在回环监听的受控提供方。"""

import asyncio
from http.server import ThreadingHTTPServer
from threading import Thread

import pytest

from app.core.permissions import PermissionUnavailable, ProjectAccess
from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.agent_validation.controlled import provider
from tests.chapter_save import save_chapter
from tests.test_chapter_one_shot_tasks import chapter_task_client
from tests.test_task_admission import Policy
from tests.test_task_worker_access import drain


@pytest.mark.parametrize("change, code", [
    ("unchanged", None),
    ("queued_revoke", "task_access_denied"),
    ("queued_cancel", None),
    ("queued_delete", None),
    ("cancel", None),
    ("revoke", "task_access_denied"),
    ("disabled", "chapter_model_changed"),
    ("limit", "chapter_budget_exhausted"),
    ("waiting", "task_access_denied"),
    ("conflicting_limits", "task_limit_exceeded"),
    ("basis", "directing_output_invalid"),
    ("correction", "task_access_denied"),
])
async def test_tool_feedback_requires_another_grant(chapter_task_client, change, code, monkeypatch):
    monkeypatch.delenv("JELLYFISH_SOURCE_AGENT", raising=False)
    client, sessions = chapter_task_client
    receipts = []
    policy = Policy()
    loop = asyncio.get_running_loop()
    if change in ("limit", "waiting"):
        monkeypatch.setenv("JELLYFISH_SOURCE_LIMITS", '{"operation":{"requests":1}}')

    def first(_):
        if change in {"revoke", "correction"}:
            policy.level = ProjectAccess.READ
        if change == "cancel":
            cancel = client.post(path + "/cancel", json={})
            asyncio.run_coroutine_threadsafe(cancel, loop).result(timeout=5).raise_for_status()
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
            accepted = await client.post(client.chapter_path + '/analysis/tasks', json={'request_id': 'analysis', 'interactive': change == 'waiting'})
            assert accepted.status_code == 201, accepted.text
            path = '/api/v1/film/tasks/' + accepted.json()['data']['task_id']
            if change == "queued_delete":
                (await client.delete(client.chapter_path)).raise_for_status()
                await drain(worker)
                assert not receipts and (await client.get(path + "/result")).status_code == 404
                return
            if change == "queued_revoke":
                policy.level = ProjectAccess.READ
            if change == "queued_cancel":
                (await client.post(path + "/cancel", json={})).raise_for_status()
            await drain(worker)
            result = (await client.get(path + '/result')).json()['data']
            if change == "cancel":
                assert len(receipts) == 1 and result["status"] == "cancelled"
                return
            if change in ("queued_revoke", "queued_cancel"):
                assert not receipts
                assert result["status"] == ("failed" if code else "cancelled")
                if code:
                    assert result["error_code"] == code
                return
            if change == "waiting":
                assert result["stage"] == "awaiting_source_answer", result
                assert result["result"]["pending"]["id"]
                policy.level = ProjectAccess.READ
                await drain(worker)
                result = (await client.get(path + '/result')).json()['data']
                assert result["status"] == "failed", result
                assert "pending" not in result["result"]
                policy.level = ProjectAccess.OPERATE
                await drain(worker)
                assert (await client.get(path + '/status')).json()['data']['status'] == 'failed'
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


@pytest.mark.parametrize("change", ["allowed", "no_story", "revoke", "changed", "disabled", "final_revoke", "temporary"])
async def test_chapter_summary_from_worker_scope(chapter_task_client, monkeypatch, change):
    """公开受理、实际 Worker、身份辨识工具和受控提供方共用任务的项目范围。"""
    from tests.agent_validation.test_identity_clues import lookup

    monkeypatch.setenv("JELLYFISH_SOURCE_AGENT", "1")
    client, sessions = chapter_task_client
    receipts = []
    question = dict(name="医生", project=True, summary_index=2)
    note = "医生名叫林渡。"
    loop = asyncio.get_running_loop()

    class StoryPolicy(Policy):
        interrupted = False

        async def allows(self, principal, action, resource):
            if change == "temporary" and resource.kind == "story" and len(receipts) == 3 and not self.interrupted:
                self.interrupted = True
                raise PermissionUnavailable
            if change == "no_story" and resource.kind == "story":
                return False
            return await super().allows(principal, action, resource)

    policy = StoryPolicy()

    def after_lookup(_):
        if change == "revoke":
            policy.level = ProjectAccess.NONE
        if change == "disabled":
            disable = client.patch('/api/v1/llm/providers/' + client.provider_id, json={"status": "disabled"})
            asyncio.run_coroutine_threadsafe(disable, loop).result(timeout=5).raise_for_status()
        if change == "changed":
            save = save_chapter(client, "/api/v1/studio/chapters/other", json={"summary": "医生退休了。"})
            asyncio.run_coroutine_threadsafe(save, loop).result(timeout=5).raise_for_status()
        return lookup(question)[0]

    def reply(_):
        if change == "final_revoke":
            policy.level = ProjectAccess.NONE
        return '{"identities":[{"name":"医生","unit":1,"excerpt":"医生","reason":"到来","attributes":{"kind":"person"}}]}'
    cases = iter([lookup(question), (after_lookup, 'tool_calls'), (reply, 'stop')])
    with ThreadingHTTPServer(("127.0.0.1", 0), provider(receipts, cases)) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        worker = TaskWorker(sessions, policy=policy)
        try:
            async with sessions.begin() as db:
                model_provider = await db.get(Provider, client.provider_id)
                model_provider.base_url = f"http://127.0.0.1:{server.server_port}/v1"
            source = await client.post('/api/v1/studio/chapters', json=dict(
                id='other', project_id='project', index=2, title='前情', summary=note, raw_text='另一章正文'))
            source.raise_for_status()
            saved = await save_chapter(client, client.chapter_path, json={'raw_text': '医生来了。'})
            saved.raise_for_status()
            before = (await client.get(client.chapter_path)).raise_for_status().json()['data']
            accepted = await client.post(client.chapter_path + '/analysis/tasks', json=dict(
                request_id='clue', scope='identity_reading', basis_version=saved.json()['data']['basis_version']))
            accepted.raise_for_status()
            path = '/api/v1/film/tasks/' + accepted.json()['data']['task_id']
            await drain(worker)
            result = (await client.get(path + '/result')).json()['data']
            assert '另一章正文' not in str(receipts)
            if change == "no_story":
                assert note not in str(receipts)
                assert '无权访问' in receipts[1]['request']['messages'][-1]['content']
            else:
                assert note in receipts[1]['request']['messages'][-1]['content']
            if change in ("revoke", "changed", "disabled"):
                assert len(receipts) == 2, str(result)
                assert result["error_code"] == {
                    "revoke": "task_access_denied", "changed": "directing_output_invalid", "disabled": "chapter_model_changed",
                }[change]
                assert (await client.get(client.chapter_path)).raise_for_status().json()['data'] == before
            else:
                assert len(receipts) == 3
                if change == "temporary":
                    assert policy.interrupted
                if change == "final_revoke":
                    assert result["error_code"] == "task_access_denied", str(result)
                    return
                assert result['status'] == 'succeeded', str(result)
        finally:
            worker.text_pool.shutdown()
            server.shutdown()
            thread.join()


@pytest.mark.asyncio
@pytest.mark.parametrize("chapter_task_client", ["sqlite", "mysql"], indirect=True)
@pytest.mark.parametrize("revoke_after", [1, 2, None])
async def test_identity_correction_checks_each_round(chapter_task_client, monkeypatch, revoke_after):
    """语义补查的两轮自动修正分别重核。失权时不交付，恢复资格不重发。"""
    from app.api.permissions import get_permission_policy
    from tests.agent_validation.test_identity_corrections import correction_sample

    monkeypatch.setenv("JELLYFISH_SOURCE_AGENT", "1")
    client, sessions = chapter_task_client
    receipts = []
    policy = Policy()
    client._transport.app.dependency_overrides[get_permission_policy] = lambda: policy
    raw, replies = correction_sample("limit")

    def answer(_):
        if len(receipts) == revoke_after:
            policy.level = ProjectAccess.READ
        return replies[len(receipts) - 1][0]

    with ThreadingHTTPServer(("127.0.0.1", 0), provider(receipts, iter([(answer, "stop")] * 3))) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        worker = TaskWorker(sessions, policy=policy)
        try:
            async with sessions.begin() as db:
                model_provider = await db.get(Provider, client.provider_id)
                model_provider.base_url = f"http://127.0.0.1:{server.server_port}/v1"
            saved = await save_chapter(client, client.chapter_path, json={"raw_text": raw})
            basis = saved.raise_for_status().json()["data"]["basis_version"]
            before = (await client.get(client.chapter_path)).json()["data"]
            accepted = await client.post(client.chapter_path + "/analysis/tasks", json={
                "request_id": "corrections", "scope": "identity_reading", "basis_version": basis,
            })
            path = "/api/v1/film/tasks/" + accepted.raise_for_status().json()["data"]["task_id"]
            await drain(worker)
            result = (await client.get(path + "/result")).raise_for_status().json()["data"]
            after = (await client.get(client.chapter_path)).json()["data"]
            assert len(receipts) == (revoke_after or 3), result
            assert "黑衣人就是林渡" in str(receipts[0]["request"])
            assert sum(stage["requests"] for stage in result["usage"]["stages"].values()) == len(receipts)
            if revoke_after:
                assert result["error_code"] == "task_access_denied"
                assert before == after
                policy.level = ProjectAccess.OPERATE
                await drain(worker)
                assert (await client.get(path + "/result")).json()["data"] == result
                assert len(receipts) == revoke_after
            else:
                assert result["status"] == "succeeded"
                assert after["understanding"]["identity_reading"]["rounds_used"] == 2
                assert result["result"]["budget"]["operation"]["used"]["corrections"] == 2
        finally:
            worker.text_pool.shutdown()
            server.shutdown()
            thread.join()
