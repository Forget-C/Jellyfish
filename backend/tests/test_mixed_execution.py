"""H-02. Exercise maintenance and replay on a disposable MySQL copy."""
from dataclasses import replace
import json
import os
import subprocess
import sys

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.contracts.directing.workspace import DivisionTaskRequest
from app.models import Chapter, FileItem, FileUsage, Project, Task, TaskEvent, TaskInput, TaskOutput
from app.models.directing import DivisionVersion, StoryboardDraft
from app.models.llm import Provider
from app.services.directing.division import DivisionService
from app.services.directing.task_query import read_directing_task
from tests.test_execution_inventory import inspect_inventory, snapshot
from tests.test_execution_preflight import rehearsal, loopback  # noqa: F401
from tests.test_task_admission import Policy
from tests.test_tenant_access import access

REQUEST = DivisionTaskRequest(request_id='original', source_version='basis')


async def seed(db, endpoint):
    db.add_all([Project(id='p', tenant_id='one', name='同名', style='other'),
                Project(id='q', tenant_id='two', name='同名', style='other'),
                Provider(id='local', tenant_id='one', name='合成', provider_key='openai', base_url=endpoint),
                FileItem(id='file', tenant_id='one', name='合成', type='image', storage_key='photo')])
    await db.flush()
    db.add(Chapter(id='chapter', project_id='p', index=1, title='手改', raw_text='修订正文'))
    db.add(Task(id='done', tenant_id='one', initiator_user_id='same', project_id='p', kind='directing_divide',
                target_type='directing_chapter', target_id='chapter', status='succeeded', provider_id='local',
                input_snapshot=dict(agent_request_id='original', agent_request=REQUEST.model_dump(mode='json'),
                                    agent_input={'source_version': 'basis'}),
                result={'scenes': [dict(title='开场', excerpt='原文', purpose='介绍')]},
                storyboard_interaction={'resume': {'step': 1}, 'budget_usage': {'output': 20}, 'choice': '手改'}))
    await db.flush()
    db.add_all([TaskInput(task_id='done', ordinal=0, role_path='reference', file_id='file'),
                TaskOutput(task_id='done', ordinal=0, file_id='file'),
                FileUsage(project_id='p', file_id='file', usage_kind='asset_image', source_ref='asset'),
                TaskEvent(task_id='done', cursor=1, type='completed', payload={'title': '开场'}),
                DivisionVersion(id='version', chapter_id='chapter', number=1, origin='ai', source_version='basis',
                                sequence_count=1, source_task_id='done', snapshot={'title': '手改'}, mapping={}),
                StoryboardDraft(id='draft', chapter_id='chapter', revision=1, name='手改', stage='configure',
                                raw_text='修订正文', scenes=[], task_ids={'scene': 'done'})])


async def replay(engine):
    async with replace(access(engine, 'one'), policy=Policy()).session() as db, db.begin():
        receipt = await DivisionService(db, 'p').submit_analysis('chapter', REQUEST)
        assert receipt.reused and receipt.task_id == 'done' and receipt.status == 'succeeded'
        result = await read_directing_task(db, 'p', receipt.task_id)
        assert result.source_version == 'basis' and result.division.scenes[0].title == '开场'


def detach(url, tenant='one', project='p'):
    command = subprocess.run([sys.executable, '-m', 'app.scripts.detach_execution_step', tenant, project, 'done'],
                             env={'PATH': os.environ['PATH'], 'JELLYFISH_STORYBOARD_COPY_URL': url},
                             capture_output=True, text=True, timeout=30, check=True)
    return json.loads(command.stdout)


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_H02') != '1', reason='requires disposable Docker MySQL')
async def test_mixed_execution(tmp_path, loopback):
    with rehearsal() as (_, _, url):
        env = {'PATH': os.environ['PATH'], 'DATABASE_URL': url}
        subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
        photo = tmp_path / 'photo'
        photo.write_bytes(b'synthetic')
        engine = create_async_engine(url)
        sessions = async_sessionmaker(engine)
        try:
            async with sessions.begin() as db:
                await seed(db, loopback[0])
            seeded = await snapshot(sessions)
            subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
            report = json.loads(inspect_inventory(url).stdout)
            assert report['tasks']['done']['keep'] == [
                'budget_usage', 'draft:draft:scene', 'event:1', 'result', 'submission', 'task_inputs:file',
                'task_outputs:file', 'version:version']
            assert report['files']['file']['uses'] == ['p:asset_image:asset']
            await replay(engine)
            assert detach(url, 'two', 'q')['block'] == ['ownership_unknown']
            assert seeded == await snapshot(sessions)
            async with sessions.begin() as db:
                row = await db.get(Task, 'done')
                original = row.storyboard_interaction
                row.storyboard_interaction = {**original, 'resume': {'step': 1, 'choice': '已采用'}}
            mixed = await snapshot(sessions)
            assert detach(url) == dict(tenant='one', project='p', task='done', removed=[], block=['mixed_checkpoint'])
            assert mixed == await snapshot(sessions)
            async with sessions.begin() as db:
                row = await db.get(Task, 'done')
                row.storyboard_interaction = {**original, 'resume': {'step': True}}
            assert detach(url)['block'] == ['mixed_checkpoint']
            async with sessions.begin() as db:
                row = await db.get(Task, 'done')
                row.storyboard_interaction = original
                # JSON 中 True 与 1 的 Python 比较相等，强制写回原整数。
                from sqlalchemy.orm.attributes import flag_modified
                flag_modified(row, "storyboard_interaction")
            before = await snapshot(sessions)
            assert detach(url)['removed'] == ['storyboard_interaction.resume.step']
            await replay(engine)
            before['tasks'][0].storyboard_interaction.pop('resume')
            assert before == await snapshot(sessions)
            assert photo.read_bytes() == b'synthetic' and not loopback[1]
        finally:
            await engine.dispose()
