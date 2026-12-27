"""New workbench chapter operations with both old creation paths stopped."""

import asyncio
import json
from types import SimpleNamespace

import pytest
from sqlalchemy import event

from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Chapter
from app.models.task import Task
from app.task_worker import TaskWorker
from tests.directing.test_store import database
from tests.one_shot_cutover import cutover_client

CHAPTER = '/api/v1/studio/projects/p1/directing/chapters/ch1'
SOURCE = '前厅点灯。次日，后院下雨。'


@pytest.mark.asyncio
async def test_division_and_shooting_check_run_without_legacy_paths(tmp_path, monkeypatch):
    class ModelReply:
        def __init__(self, **_params):
            pass

        def invoke(self, messages, *, max_tokens=None):
            assert SOURCE in messages[1].content
            assert '已改原文' not in messages[1].content
            if '整章拍摄检查' in messages[0].content:
                assert '保持前厅灯光' in messages[1].content
                result = {'issues': [{'id': 'light', 'category': 'visibility', 'kind': 'supported',
                    'excerpt': '前厅点灯', 'note_id': 'lighting', 'problem': '保留光线变化',
                    'suggestion': '前厅灯光持续', 'proposed_change': 'update'}]}
            else:
                assert max_tokens and max_tokens > 0
                result = {'scenes': [
                    {'title': '前厅', 'excerpt': '前厅点灯。', 'purpose': '室内开场'},
                    {'title': '后院', 'excerpt': '次日，后院下雨。', 'purpose': '次日转场'},
                ]}
            return SimpleNamespace(content=json.dumps(result))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ModelReply)
    async with database(tmp_path) as sessions:
        async with sessions.begin() as db:
            (await db.get(Chapter, 'ch1')).raw_text = SOURCE
            db.add(Provider(tenant_id="default", id='provider', provider_key='openai', name='Model service',
                            base_url='https://model.invalid/v1', api_key='test'))
            await db.flush()
            db.add(Model(id='text', provider_id='provider', name='text-model', category='text'))
            await db.flush()
            db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id='text'))

        async with cutover_client(sessions, monkeypatch) as client:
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
            receipt_queries = []
            def record_lookup(_conn, _cursor, statement, _params, _context, _many):
                if 'FROM tasks' in statement and 'JSON_EXTRACT' in statement.partition('WHERE')[2]:
                    receipt_queries.append(statement)

            event.listen(sessions.kw['bind'].sync_engine, 'before_cursor_execute', record_lookup)
            division_response, division_duplicate = await asyncio.gather(*(
                client.post(CHAPTER + '/division/tasks', json=analysis) for _ in range(2)))
            assert division_response.status_code == 201, division_response.text
            check_response, check_duplicate = await asyncio.gather(*(
                client.post(CHAPTER + '/shooting-checks/tasks', json=check) for _ in range(2)))
            assert check_response.status_code == 201, check_response.text
            event.remove(sessions.kw['bind'].sync_engine, 'before_cursor_execute', record_lookup)
            assert len(receipt_queries) == 4  # One lookup per submission, including both replays.
            division_id = division_response.json()['data']['task_id']
            check_id = check_response.json()['data']['task_id']
            assert division_duplicate.json()['data']['task_id'] == division_id
            assert check_duplicate.json()['data']['task_id'] == check_id
            async with sessions.begin() as db:
                (await db.get(Chapter, 'ch1')).raw_text = '已改原文'
            replay = await client.post(CHAPTER + '/division/tasks', json=analysis)
            assert replay.json()['data']['task_id'] == division_id and replay.json()['data']['reused']
            replay_check = await client.post(CHAPTER + '/shooting-checks/tasks', json=check)
            assert replay_check.json()['data']['task_id'] == check_id and replay_check.json()['data']['reused']
            conflict = await client.post(CHAPTER + '/division/tasks', json={**analysis, 'instruction': '另按镜头划分'})
            assert conflict.status_code == 409
            conflict = await client.post(CHAPTER + '/shooting-checks/tasks', json={**check, 'model_id': 'changed'})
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

            # A historical shooting check has the same business identity in its older request field.
            async with sessions.begin() as db:
                row = await db.get(Task, check_id)
                row.input_snapshot = {'request': row.input_snapshot['agent_request'], 'run_args': row.input_snapshot['agent_input']}
            legacy_replay = await client.post(CHAPTER + '/shooting-checks/tasks', json=check)
            assert legacy_replay.json()['data'] == {'task_id': check_id, 'status': 'succeeded', 'reused': True}
            legacy_conflict = await client.post(CHAPTER + '/shooting-checks/tasks', json={**check, 'model_id': 'other'})
            assert legacy_conflict.status_code == 409

            # 同号新章不能在工作台、历史、预览或拍摄检查中取得旧任务。
            chapters = '/api/v1/studio/chapters'
            for text in ('另一份正文', SOURCE):
                assert (await client.delete(chapters + '/ch1')).is_success
                created = await client.post(chapters, json={
                    'project_id': 'p1', 'id': 'ch1', 'title': '重建', 'index': 1, 'raw_text': text})
                assert created.is_success, created.text
                assert (await client.get(CHAPTER)).json()['data']['task_ids'] == []
                assert (await client.get(CHAPTER + '/division/history')).json()['data']['total'] == 0
                for path in (f'/division/analyses/{division_id}', f'/shooting-checks/{check_id}'):
                    assert (await client.get(CHAPTER + path)).status_code in (404, 422)
                latest = await client.get(CHAPTER + '/shooting-checks', params={'source_version': source_version})
                assert latest.json()['data'] is None
            draft = {'source_version': source_version, 'source_task_id': division_id, 'baseline': [],
                     'members': [{'key': 'one', 'title': '新场', 'span': {'start': 0, 'end': len(SOURCE)}}],
                     'lineage': [], 'exited_sequence_ids': []}
            assert (await client.post(CHAPTER + '/division/preview', json=draft)).status_code == 422
            fresh = await client.post(CHAPTER + '/division/tasks', json={**analysis, 'request_id': 'new'})
            assert fresh.status_code == 201, fresh.text
            assert fresh.json()['data']['task_id'] != division_id
