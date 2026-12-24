"""旧分派退役后仍能读取终态历史结果。"""

import asyncio

import httpx
import pytest

from app.models.llm import Model, Provider
from app.models.task import Task
from app.services.task_service import TaskService
from app.task_worker import TaskWorker
from tests.directing.test_api import client_for
from tests.directing.test_store import database, workbench_sessions


@pytest.mark.asyncio
async def test_retired_script_task_is_rejected_and_historical_result_remains_readable(tmp_path, monkeypatch):
    archived = {'simplified_script_text': '旧正文。', 'simplification_summary': '原摘要。'}

    def unexpected_model(**_):
        pytest.fail('旧任务不应再调用模型')

    monkeypatch.setattr('app.task_worker.build_langchain_chat', unexpected_model)
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        scoped = await workbench_sessions(sessions)
        async with scoped.begin() as db:
            db.add(Provider(tenant_id='default', id='legacy-provider', provider_key='openai', name='OpenAI', api_key='fixture',
                            base_url='https://model.invalid/v1'))
            await db.flush()
            db.add(Model(id='legacy-model', provider_id='legacy-provider', name='current-name', category='text'))
            await db.flush()
            snapshot = {'run_args': {'script_text': '下了一整夜的雨终于停了。'}, 'model_id': 'legacy-model',
                        'model_name': 'legacy-name', 'provider_key': 'openai'}
            service = TaskService(db)
            async def seed_task():
                task = await service.submit(kind='script_simplify', title='旧精简',
                    target_type='script_simplification', target_id='ch1', project_id='p1',
                    provider_id='legacy-provider', snapshot=snapshot)
                task.tenant_id = 'default'
                task.initiator_user_id = 'admin'
                task.input_snapshot = snapshot
                return task

            history = await seed_task()
            await service.claim(history.id, worker_id='pre-cutover-worker')
            await service.finish(history.id, result=archived)
            queued = await seed_task()
            history_id, queued_id = history.id, queued.id

        async with httpx.AsyncClient() as provider:
            worker = TaskWorker(sessions, client=provider)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=True)

        async with sessions() as db:
            assert (await db.get(Task, queued_id)).input_snapshot == snapshot
        response = await client.get(f'/api/v1/film/tasks/{history_id}/result')
        assert response.is_success, response.text
        result = response.json()['data']
        assert result['status'] == 'succeeded' and result['result'] == archived
        assert result['output_version'] is None

        response = await client.get(f'/api/v1/film/tasks/{queued_id}/result')
        assert response.is_success, response.text
        result = response.json()['data']
        assert result['status'] == 'failed'
        assert '旧任务快照已退役' in result['error']
