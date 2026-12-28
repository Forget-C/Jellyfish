"""U-12 人工停止回退，分库保全升级后差额。"""
from dataclasses import replace
from http.server import ThreadingHTTPServer
import os
import subprocess
import sys
from threading import Thread

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models import Chapter, Task
from app.schemas.studio.projects import ChapterRead, ChapterSave
from app.services.chapters.history import receipt, update_chapter
from tests.agent_validation.controlled import provider
from tests.test_execution_preflight import SOURCE, RESTORE, inventory, rehearsal
from tests.test_mixed_execution import seed
from tests.test_retire_media import videos  # noqa: F401
from tests.test_task_admission import Policy
from tests.test_tenant_access import access
from tests.test_upgrade_reentry import task, upgrade


@pytest.fixture
def dropped():
    calls = []
    with ThreadingHTTPServer(('127.0.0.1', 0), provider(calls, iter([('', 'unknown')]))) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', calls
        finally:
            server.shutdown()
            thread.join()


def connect(url):
    return create_async_engine(url, poolclass=NullPool)


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U12') != '1', reason='requires disposable Docker MySQL')
async def test_stop_rollback(tmp_path, videos, dropped):
    endpoint, calls, ready = videos
    address, received = dropped
    with rehearsal() as (sql, dump, url), httpx.Client(trust_env=False) as client:
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'],
                       env=dict(PATH=os.environ['PATH'], DATABASE_URL=url), check=True)
        photo = tmp_path / 'photo'
        photo.write_bytes(b'synthetic')
        remote = client.post(endpoint + '/videos', json={'prompt': 'sample'}).json()
        assert remote == {'id': 'remote1', 'status': 'queued'}
        video = endpoint + '/videos/' + remote['id']
        async with async_sessionmaker(connect(url)).begin() as db:
            await seed(db, endpoint)
            db.add(Task(id='video', tenant_id='one', initiator_user_id='same', project_id='p',
                        kind='video_generation', target_type='directing_video', target_id='chapter',
                        provider_id='local', provider_task_id=remote['id'], status='running', stage='running'))
        sql('SET GLOBAL read_only=ON')
        assert client.get(video).json()['status'] == 'in_progress'
        original = photo.read_bytes()
        backup = dump(SOURCE)
        sql('CREATE DATABASE ' + RESTORE)
        sql(backup, RESTORE)
        assert dump(RESTORE) == backup
        upgrade(url)
        baseline = dump(SOURCE)
        before = inventory(url)
        assert before['revision'] == 'c05b09000001'
        unknown, media = SOURCE + '_unknown', SOURCE + '_media'
        for name in (unknown, media):
            sql('CREATE DATABASE ' + name)
            sql(baseline, name)
            assert dump(name) == baseline
        sql('SET GLOBAL read_only=OFF')

        user = replace(access(connect(url), 'one'), policy=Policy())
        async with user.session() as db, db.begin():
            chapter = ChapterRead.model_validate(await db.get(Chapter, 'chapter'))
            assert chapter.title == '手改'
            saved = await update_chapter(db, 'chapter', ChapterSave(
                request_id='edit', title='切换后修订', expected_basis_version=chapter.basis_version))
        sql('SET GLOBAL super_read_only=ON')
        edited = dump(SOURCE)
        assert edited != baseline
        assert inventory(url) == before  # 任务盘点不能替代业务差额核对。
        async with user.session() as db:
            assert (await receipt(db, 'chapter', 'edit')).title == saved.title == '切换后修订'

        sql('SET GLOBAL super_read_only=OFF')
        other = url.replace(SOURCE, unknown)
        with pytest.raises(httpx.RemoteProtocolError):
            client.post(address + '/chat/completions', json={'user': 'send-1', 'messages': []})
        async with async_sessionmaker(connect(other)).begin() as db:
            db.add(task('send-1', status='failed', stage='failed', error_code='chapter_request_unknown',
                        input_snapshot={'agent_request_id': 'send-1'}, storyboard_interaction={'resume': {'step': 1}}))
        sql('SET GLOBAL super_read_only=ON')
        pending = dump(unknown)
        assert pending != baseline
        assert 'request_unknown' in inventory(other)['tasks']['send-1']['block']

        # 仅远端变化，库和原件都还与升级后基线相同。
        ready[remote['id']] = b'completed-video'
        assert client.get(video).json()['status'] == 'completed'
        clip = tmp_path / 'clip'
        clip.write_bytes(client.get(video + '/content').content)
        assert inventory(url.replace(SOURCE, media)) == before
        assert 'remote_receipt' in before['tasks']['video']['keep']
        assert sql('SELECT provider_task_id FROM tasks WHERE id="video"', media) == b'remote1\n'
        assert sql('SELECT @@global.super_read_only') == b'1\n'
        assert dump(media) == baseline and dump(RESTORE) == backup
        assert dump(SOURCE) == edited and dump(unknown) == pending
        async with user.session() as db:
            assert (await db.get(Chapter, 'chapter')).title == '切换后修订'
        assert photo.read_bytes() == original and clip.read_bytes() == b'completed-video'
        assert [row['request']['user'] for row in received] == ['send-1']
        assert calls == [('POST', '/videos'), ('GET', '/videos/remote1'),
                         ('GET', '/videos/remote1'), ('GET', '/videos/remote1/content')]
