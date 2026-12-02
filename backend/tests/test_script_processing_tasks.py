"""退役创建入口后仍执行队列中的原始文本快照，并保留历史结果形状。"""

import asyncio
import json

import httpx
import pytest

from app.models.llm import Model, Provider
from app.models.task import Task
from app.services.task_service import TaskService
from app.task_worker import TaskWorker
from tests.directing.test_api import client_for
from tests.directing.test_store import database
from tests.test_script_processing_agents import _MockChatModel


@pytest.mark.asyncio
async def test_pre_cutover_script_task_can_finish_and_original_result_remains_readable(tmp_path, monkeypatch):
    original = {'simplified_script_text': '夜雨停了。', 'simplification_summary': '缩短天气描写。'}
    archived = {'simplified_script_text': '旧正文。', 'simplification_summary': '原摘要。'}
    monkeypatch.setattr('app.task_worker.build_langchain_chat', lambda **_: _MockChatModel(json.dumps(original)))
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        async with sessions.begin() as db:
            db.add(Provider(id='legacy-provider', provider_key='openai', name='OpenAI', api_key='fixture',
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
        for task_id, expected in ((history_id, archived), (queued_id, original)):
            response = await client.get(f'/api/v1/film/tasks/{task_id}/result')
            assert response.is_success, response.text
            result = response.json()['data']
            assert result['status'] == 'succeeded' and result['result'] == expected
            assert result['output_version'] is None
