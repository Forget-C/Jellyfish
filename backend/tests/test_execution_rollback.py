"""U-11. Restore an offline rehearsal using the previous application tree."""
import os
import subprocess
import sys

import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models import Task
from app.services.directing.task_query import read_directing_task
from tests.test_tenant_access import access
from tests.test_execution_inventory import snapshot
from tests.test_execution_preflight import SOURCE, RESTORE, rehearsal, stop_old_api, loopback  # noqa: F401
from tests.test_mixed_execution import seed, detach
from tests.test_upgrade_reentry import task, upgrade

VERSION = '335698f5826297c4bde13b71ee435bb8f60308bf'


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U11') != '1', reason='requires disposable Docker MySQL and Git history')
async def test_restore_without_new_effects(tmp_path, monkeypatch, loopback):
    archive = subprocess.check_output(['git', 'archive', VERSION, 'app', 'alembic', 'alembic.ini',
                                       'pyproject.toml', 'uv.lock'])
    subprocess.run(['tar', '-xf', '-', '-C', tmp_path], input=archive, check=True)
    photo = tmp_path / 'photo'
    photo.write_bytes(b'synthetic')
    with rehearsal() as (sql, dump, url), httpx.Client(base_url=loopback[0], trust_env=False) as client:
        env = dict(PATH=os.environ['PATH'], DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], cwd=tmp_path, env=env, check=True)
        assert sql('SELECT version_num FROM alembic_version', SOURCE) == b'c08023000001\n'
        engine = create_async_engine(url, poolclass=NullPool)
        sessions = async_sessionmaker(engine)
        async with sessions.begin() as db:
            await seed(db, loopback[0])
            db.add(task('old', status='queued', stage='queued', storyboard_interaction={'resume': {'step': 7}}))
            db.add(Task(id='remote', tenant_id='one', initiator_user_id='same', project_id='p',
                        kind='image_generation', status='running', provider_id='local', provider_task_id='original'))
        sql('SET GLOBAL event_scheduler=OFF')
        sql('SET GLOBAL read_only=ON')
        baseline = await snapshot(sessions)
        backup = dump(SOURCE)
        saved = photo.read_bytes()
        assert client.get('/original').text == 'accepted:running'
        sql('CREATE DATABASE ' + RESTORE)
        sql(backup, RESTORE)
        assert dump(RESTORE) == backup
        upgrade(url)
        assert detach(url)['removed'] == ['storyboard_interaction.resume.step']
        sql('SET GLOBAL super_read_only=ON')
        after = await snapshot(sessions)
        before = await snapshot(async_sessionmaker(create_async_engine(url.replace(SOURCE, RESTORE), poolclass=NullPool)))
        assert before == baseline
        next(row for row in before['tasks'] if row.id == 'done').storyboard_interaction.pop('resume')
        assert before == after
        assert saved == photo.read_bytes()
        assert client.get('/original').text == 'accepted:running'
        assert loopback[1] == [('GET', '/original')] * 2

        def restore(version):
            assert sql('SELECT @@global.super_read_only, @@global.event_scheduler') == b'1\tOFF\n'
            assert sql("SELECT COUNT(*) FROM information_schema.processlist WHERE id<>CONNECTION_ID()") == b'0\n'
            if version != VERSION or dump(RESTORE) != backup:
                raise ValueError('unverified backup')
            (tmp_path / 'restored').write_bytes(saved)
            return url.replace(SOURCE, RESTORE)

        for invalid in (None, 'wrong'):
            with pytest.raises(ValueError, match='unverified backup'):
                restore(invalid)
            assert sql('SELECT @@global.super_read_only') == b'1\n'
        restored = restore(VERSION)
        with monkeypatch.context() as context:
            context.chdir(tmp_path)
            stop_old_api(dict(env, DATABASE_URL=restored))
        with pytest.raises(subprocess.CalledProcessError) as blocked:
            sql("UPDATE tasks SET status='running' WHERE id='old' AND status='queued'", RESTORE)
        assert b'ERROR 1290' in blocked.value.stderr
        recovered = create_async_engine(restored, poolclass=NullPool)
        async with access(recovered, 'one').session() as db:
            result = await read_directing_task(db, 'p', 'done')
            assert result.source_version == 'basis' and result.division.scenes[0].title == '开场'
        assert await snapshot(async_sessionmaker(recovered)) == baseline
        assert dump(RESTORE) == backup
        assert (tmp_path / 'restored').read_bytes() == photo.read_bytes()
        assert client.get('/original').text == 'accepted:running'
        assert loopback[1] == [('GET', '/original')] * 3
