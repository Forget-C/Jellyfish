"""隔离管理页划分测试，仅在文字供应商边界提供固定输出。"""

import asyncio
import json
import os
import time
from contextlib import asynccontextmanager
from typing import ClassVar

import uvicorn

from app import task_worker
from app.bootstrap import bootstrap_all_registries
from app.dependencies import get_db
from app.models.llm import Model, ModelSettings, Provider
from tests.test_chapter_one_shot_tasks import _MockChatModel
from tests.generation_canvas_browser_server import app, database, engine, prepare, sessions


class ControlledTextModel(_MockChatModel):
    """返回实际原文中的连续场次和一个对象，由真实 Worker 校验交付。"""

    failed_once: ClassVar[bool] = False

    def __init__(self, **_kwargs):
        super().__init__('')

    def _generate(self, messages, **kwargs):
        """根据冻结的业务请求选择对应固定模型输出。"""
        arguments = json.loads(messages[-1].content)
        if 'raw_text' in arguments:
            payload = {'classifications': [{'excerpt': arguments['raw_text'], 'category': '剧情正文'}]}
        elif 'shooting_preparation' in arguments and arguments['script_text'] == '他走进前厅。':
            payload = {'issues': []}
        elif 'shooting_preparation' in arguments:
            payload = {'issues': [{'id': 'route', 'category': 'path', 'kind': 'optional',
                'excerpt': '前厅点灯。', 'problem': '点灯动作可以补充说明', 'suggestion': '人物走到灯旁再点灯',
                'proposed_change': 'add'}]}
            notes = arguments['shooting_preparation']['notes']
            if notes:
                payload['issues'].append({'id': 'revise', 'category': 'position', 'kind': 'supported',
                    'excerpt': '前厅点灯。', 'note_id': notes[0]['id'], 'problem': '明确点灯位置',
                    'suggestion': '人物在前厅的灯旁点灯', 'proposed_change': 'update'})
        elif arguments.get('script_text', '').startswith('🌧雨。晴。街巷灯火。'):
            time.sleep(float(os.environ.get('DIVISION_FIXTURE_DELAY', '0')))
            payload = {'scenes': [
                {'title': '晴雨', 'excerpt': '🌧雨。晴。', 'purpose': '天气变化'},
                *[{'title': f'街巷{index}', 'excerpt': ('街巷灯火。\n' * 10).rstrip(), 'purpose': '街景'}
                  for index in range(13)],
                {'title': '落日', 'excerpt': '落日。', 'purpose': '时间变化'},
            ]}
        elif arguments.get('script_text') == '雨停。':
            if not ControlledTextModel.failed_once:
                from httpx import ReadTimeout
                ControlledTextModel.failed_once = True
                raise ReadTimeout('controlled division failure')
            payload = {'scenes': [{'title': '雨停', 'excerpt': '雨停。', 'purpose': '天气变化'}]}
        elif 'existing_assets' in arguments:
            assert arguments['script_text'] == '前厅点灯。'
            payload = {'objects': [{'kind': 'scene', 'name': '前厅', 'description': '灯光亮起', 'excerpt': '前厅'}]}
        else:
            time.sleep(float(os.environ.get('DIVISION_FIXTURE_DELAY', '0')))
            assert arguments['script_text'] == '前厅点灯。后院下雨。'
            payload = {'scenes': [
                {'title': 'AI 前厅', 'excerpt': '前厅点灯。', 'purpose': '室内点灯'},
                {'title': 'AI 后院', 'excerpt': '后院下雨。', 'purpose': '地点转换'},
            ]}
        self._response = json.dumps(payload, ensure_ascii=False)
        return super()._generate(messages, **kwargs)


@asynccontextmanager
async def lifespan(_app):
    """执行隔离数据库的真实排队任务，随测试服务关闭。"""
    task_worker.build_langchain_chat = ControlledTextModel
    worker = task_worker.TaskWorker(sessions)

    async def tick():
        while True:
            await worker.tick()
            await asyncio.sleep(.05)

    runner = asyncio.create_task(tick())
    try:
        yield
    finally:
        runner.cancel()
        for job in worker.jobs.values():
            job.cancel()
        await asyncio.gather(runner, *list(worker.jobs.values()), return_exceptions=True)
        worker.text_pool.shutdown(wait=False)
        await engine.dispose()


async def setup():
    """只写入隔离测试数据库的项目和文字模型配置。"""
    await prepare()
    async with sessions.begin() as db:
        db.add(Provider(tenant_id='default', id='division-provider', provider_key='openai', name='openai', base_url='https://fixture.test/v1', api_key='fixture'))
        await db.flush()
        db.add(Model(id='division-model', name='fixture-text', category='text', provider_id='division-provider', params={}))
        await db.flush()
        db.add(ModelSettings(tenant_id='default', id=1, default_text_model_id='division-model'))


if __name__ == '__main__':
    bootstrap_all_registries()
    asyncio.run(setup())
    app.dependency_overrides[get_db] = database
    app.router.lifespan_context = lifespan
    uvicorn.run(app, host='127.0.0.1', port=int(os.environ['CANVAS_BROWSER_PORT']), timeout_graceful_shutdown=5)
