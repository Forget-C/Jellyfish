"""New workbench chapter operations with both old creation paths stopped."""

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi import APIRouter, FastAPI

from app.api.v1.routes.film.task_status import router as tasks
from app.api.v1.routes.studio.directing import router as directing
from app.dependencies import get_db
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Chapter
from app.task_worker import TaskWorker
from tests.directing.test_store import database

CHAPTER = '/api/v1/studio/projects/p1/directing/chapters/ch1'
SOURCE = '前厅点灯。次日，后院下雨。'


@pytest.mark.asyncio
async def test_division_and_shooting_check_run_without_legacy_paths(tmp_path, monkeypatch):
    def legacy_dispatch(*_args):
        pytest.fail('workbench task called legacy Worker dispatch')

    class ModelReply:
        def __init__(self, **_params):
            pass

        def invoke(self, messages):
            assert SOURCE in messages[1].content
            assert '已改原文' not in messages[1].content
            if '整章拍摄检查' in messages[0].content:
                assert '保持前厅灯光' in messages[1].content
                result = {'issues': [{'id': 'light', 'category': 'visibility', 'kind': 'supported',
                    'excerpt': '前厅点灯', 'note_id': 'lighting', 'problem': '保留光线变化',
                    'suggestion': '前厅灯光持续', 'proposed_change': 'update'}]}
            else:
                result = {'scenes': [
                    {'title': '前厅', 'excerpt': '前厅点灯。', 'purpose': '室内开场'},
                    {'title': '后院', 'excerpt': '次日，后院下雨。', 'purpose': '次日转场'},
                ]}
            return SimpleNamespace(content=json.dumps(result))

    monkeypatch.setattr('app.task_worker.generate_script_result', legacy_dispatch)
    monkeypatch.setattr('app.task_worker.build_langchain_chat', ModelReply)
    async with database(tmp_path) as sessions:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = SOURCE
            db.add(Provider(id='provider', provider_key='openai', name='Model service',
                            base_url='https://model.invalid/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='text', provider_id='provider', name='text-model', category='text'))
            await db.flush()
            db.add(ModelSettings(id=1, default_text_model_id='text'))

        async def request_db():
            async with sessions.begin() as db:
                yield db

        routes = APIRouter()
        chapter_pattern = '/projects/{project_id}/directing/chapters/{chapter_id}'
        retired = {chapter_pattern + suffix for suffix in ('/analyze', '/shooting-checks')}
        routes.routes.extend(route for route in directing.routes
                             if route.path not in retired or 'POST' not in route.methods)
        app = FastAPI()
        app.include_router(routes, prefix='/api/v1/studio')
        app.include_router(tasks, prefix='/api/v1/film')
        app.dependency_overrides[get_db] = request_db
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
            source_version = (await client.get(CHAPTER)).json()['data']['source_version']
            analysis = {'request_id': 'divide', 'source_version': source_version}
            check = {'request_id': 'check', 'source_version': source_version, 'model_id': 'text',
                'preparation': {'notes': [{'id': 'lighting', 'text': '保持前厅灯光', 'excerpt': '前厅点灯'}]}}
            for path, body in (('/analyze', analysis), ('/shooting-checks', check)):
                assert (await client.post(CHAPTER + path, json=body)).status_code in {404, 405}
            stale = await client.post(CHAPTER + '/division/tasks', json={**analysis, 'source_version': 'stale'})
            assert stale.status_code == 409
            invalid_preparation = {'notes': [{'id': 'wrong', 'text': '范围越界', 'scope': {'start': 0, 'end': 100}}]}
            invalid = await client.post(CHAPTER + '/shooting-checks/tasks', json={**check, 'preparation': invalid_preparation})
            assert invalid.status_code == 422
            division_response = await client.post(CHAPTER + '/division/tasks', json=analysis)
            assert division_response.status_code == 201, division_response.text
            check_response = await client.post(CHAPTER + '/shooting-checks/tasks', json=check)
            assert check_response.status_code == 201, check_response.text
            division_id = division_response.json()['data']['task_id']
            check_id = check_response.json()['data']['task_id']
            async with sessions.begin() as db:
                (await db.get(Chapter, 'ch1')).raw_text = '已改原文'
            replay = await client.post(CHAPTER + '/division/tasks', json=analysis)
            assert replay.json()['data']['task_id'] == division_id and replay.json()['data']['reused']
            replay_check = await client.post(CHAPTER + '/shooting-checks/tasks', json=check)
            assert replay_check.json()['data']['task_id'] == check_id and replay_check.json()['data']['reused']
            conflict = await client.post(CHAPTER + '/division/tasks', json={**analysis, 'instruction': '另按镜头划分'})
            assert conflict.status_code == 409
            worker = TaskWorker(sessions)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=True)
            division = (await client.get(f'/api/v1/film/tasks/{division_id}/result')).json()['data']
            assert division['status'] == 'succeeded', division
            assert [scene['excerpt'] for scene in division['result']['scenes']] == ['前厅点灯。', '次日，后院下雨。']
            history = (await client.get(CHAPTER + f'/division/analyses/{division_id}')).json()['data']
            assert history['source_changed'] and history['raw_text'] == SOURCE and history['issues'] == []
            assert history['source_version'] == source_version and history['result'] == division['result']
            generic = (await client.get(f'/api/v1/film/tasks/{check_id}/result')).json()['data']
            assert generic['status'] == 'succeeded', generic
            report = (await client.get(CHAPTER + f'/shooting-checks/{check_id}')).json()['data']
            assert report['source_text'] == SOURCE and report['preparation']['notes'][0]['text'] == '保持前厅灯光'
            assert report['report'] == generic['result']
            assert report['report']['issues'][0]['note_id'] == 'lighting'
            assert report['report']['issues'][0]['excerpt'] == '前厅点灯'
            latest = await client.get(CHAPTER + '/shooting-checks', params={'source_version': source_version})
            assert latest.json()['data'] == report
            listed = await client.get('/api/v1/film/tasks', params={'project_id': 'p1', 'target_id': 'ch1'})
            assert {item['task_id']: item['title'] for item in listed.json()['data']['items']} == {
                division_id: '分析章节场次', check_id: '整章拍摄检查',
            }
