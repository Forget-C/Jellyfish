"""Opt-in U-04. Only the container created here is ever administered."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import shutil
import socket
import subprocess
import sys
import time
from tempfile import NamedTemporaryFile
from threading import Thread
from uuid import uuid4

import httpx
import pytest

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.dev_runtime import code_version
from tests.test_execution_inventory import inspect_inventory, populate


@pytest.fixture
def loopback():
    requests = []

    class Receipts(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(('GET', self.path))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'accepted:running' if self.path == '/original' else b'unknown')

        def do_POST(self):
            requests.append(('POST', self.path))
            self.send_error(405)

    with ThreadingHTTPServer(('127.0.0.1', 0), Receipts) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', requests
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U04') != '1', reason='requires disposable Docker MySQL')
async def test_write_stop_and_restore(tmp_path, loopback):
    with rehearsal() as (sql, dump, url):
        env = {'PATH': os.environ['PATH'], 'DATABASE_URL': url}
        subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
        stop_old_api(env)
        with subprocess.Popen([sys.executable, '-m', 'app.task_worker'], env=env) as worker:
            try:
                for _ in range(40):
                    if sql("SELECT COUNT(*) FROM information_schema.processlist WHERE db='jellyfish_check_retirement_u04'") != b'0\n':
                        break
                    time.sleep(.25)
                else:
                    pytest.fail('no Worker connection')
                assert worker.poll() is None
                assert 'worker' in preflight(sql, worker)
            finally:
                if worker.poll() is None:
                    worker.terminate()
                worker.wait(timeout=20)
        assert worker.returncode == 0
        engine = create_async_engine(url)
        try:
            async with async_sessionmaker(engine).begin() as db:
                await populate(db, loopback[0])
        finally:
            await engine.dispose()
        photo = tmp_path / 'photo'
        photo.write_bytes(b'synthetic')
        version = code_version()
        before = inventory(url)
        assert before['tasks']['remote']['keep'] == ['independent_media', 'remote_receipt', 'task_inputs:file']
        assert before['tasks']['unknown']['block'] == ['request_unknown']
        assert before['tasks']['scratch']['remove'] == ['storyboard_interaction.resume.step']
        assert before['approvals']['approval']['release'] == ['approved_unexecuted']
        assert before['tasks']['foreign']['tenant'] == 'two'
        assert before['tasks']['child']['tenant'] == 'one'
        assert before['labs']['lab']['block'] == ['verify_turn']
        assert before['revision'] == 'c05b09000001'
        assert before['counts'] == dict(tasks=10, drafts=1, approvals=1, canvases=1, labs=1, files=1)
        assert preflight(sql, worker) == 'writes enabled'
        sql('SET GLOBAL super_read_only=ON')
        assert preflight(sql, worker) == 'backup missing'
        # Probe actual write denial, including privileged clients, without changing values.
        for table, column in [('tasks', 'status'), ('approval_requests', 'version'),
                              ('canvas_assistant_queue', 'state'), ('projects', 'name')]:
            with pytest.raises(subprocess.CalledProcessError) as failure:
                sql(f'UPDATE {table} SET {column}={column}', SOURCE)
            assert b'ERROR 1290' in failure.value.stderr
        backup = dump(SOURCE)
        saved = tmp_path / 'backup'
        shutil.copyfile(photo, saved)
        # Restore into a separate schema with the worker stopped and no application clients.
        sql('SET GLOBAL super_read_only=OFF')
        sql(f'CREATE DATABASE {RESTORE}')
        with pytest.raises(subprocess.CalledProcessError) as corrupt:
            sql(b'INVALID SQL', RESTORE)
        assert b'ERROR 1064' in corrupt.value.stderr
        assert dump(SOURCE) == backup
        sql(backup, RESTORE)
        restored = tmp_path / 'restored'
        shutil.copyfile(saved, restored)
        sql('SET GLOBAL super_read_only=ON')
        assert version == code_version()
        assert dump(RESTORE) == backup == dump(SOURCE)
        assert inventory(url.replace(SOURCE, RESTORE)) == before
        assert restored.read_bytes() == photo.read_bytes()
        assert preflight(sql, worker, before, inventory(url))['drafts']['draft'] == ['cross_scope:foreign']
        sql('SET GLOBAL super_read_only=OFF')
        sql("UPDATE tasks SET status='cancelled' WHERE id='child'", SOURCE)
        sql('SET GLOBAL super_read_only=ON')
        changed = dump(SOURCE)
        assert preflight(sql, worker, before, inventory(url)) == ['tasks:child']
        assert dump(SOURCE) == changed != backup
        assert restored.read_bytes() == saved.read_bytes() == photo.read_bytes()
        assert sql("SELECT provider_task_id FROM tasks WHERE id='remote'", SOURCE) == b'original\n'
        with httpx.Client(base_url=loopback[0], trust_env=False) as client:
            assert client.get('/original').text == 'accepted:running'
            assert client.get('/unknown').text == 'unknown'
        assert loopback[1] == [('GET', '/original'), ('GET', '/unknown')]


def stop_old_api(env):
    """Own the loopback listener until shutdown, then verify that the API is unreachable."""
    with socket.socket() as listener, httpx.Client(trust_env=False, timeout=.5) as client:
        listener.bind(('127.0.0.1', 0))
        health = f'http://127.0.0.1:{listener.getsockname()[1]}/health'
        fd = listener.fileno()
        command = [sys.executable, '-m', 'uvicorn', 'app.main:app', '--fd', str(fd)]
        with subprocess.Popen(command, env=env, pass_fds=(fd,)) as api:
            try:
                for _ in range(80):
                    assert api.poll() is None
                    try:
                        assert client.get(health).status_code == 200
                        break
                    except (httpx.ConnectError, httpx.ConnectTimeout):
                        time.sleep(.25)
                else:
                    pytest.fail('no API response')
            finally:
                if api.poll() is None:
                    api.terminate()
                api.wait(timeout=15)
        listener.close()
        with pytest.raises((httpx.ConnectError, httpx.ConnectTimeout)):
            client.get(health)


def inventory(url):
    result = inspect_inventory(url)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def preflight(sql, worker, baseline=None, current=None):
    if worker.poll() is None:
        return 'worker'
    if sql('SELECT @@global.super_read_only') != b'1\n':
        return 'writes enabled'
    if sql("SELECT COUNT(*) FROM information_schema.processlist WHERE id<>CONNECTION_ID() AND user<>'event_scheduler'") != b'0\n':
        return 'active clients'
    if baseline is None:
        return 'backup missing'
    changed = [f'{group}:{key}' for group in baseline['counts']
               for key in baseline[group].keys() | current[group].keys()
               if baseline[group].get(key) != current[group].get(key)]
    if changed:
        return changed
    return {group: {key: item['block'] for key, item in current[group].items() if item['block']}
            for group in current['counts']}


SOURCE = 'jellyfish_check_retirement_u04'
RESTORE = SOURCE + '_restore'


@contextmanager
def rehearsal():
    def docker(*args, data=None):
        return subprocess.run(['docker', *args], input=data, capture_output=True, check=True, timeout=60).stdout

    password = uuid4().hex
    container = docker('run', '--pull=never', '--rm', '-d', '-p', '127.0.0.1::3306',
                       '-e', f'MYSQL_ROOT_PASSWORD={password}', '-e', f'MYSQL_DATABASE={SOURCE}',
                       'mysql:9.0').decode().strip()
    try:
        def mysql(*args, data=None):
            return docker('exec', '-i', '-e', f'MYSQL_PWD={password}', container, *args, data=data)

        def sql(statement, *database):
            return mysql('mysql', '-N', '-B', *database,
                         data=statement.encode() if isinstance(statement, str) else statement)

        def dump(database):
            return mysql('mysqldump', '--skip-comments', '--single-transaction', '--order-by-primary',
                         '--set-gtid-purged=OFF', database)

        port = docker('port', container, '3306/tcp').decode().strip().split(':')[-1]
        for _ in range(50):
            try:
                mysql('mysqladmin', '-h127.0.0.1', 'ping')
                break
            except subprocess.CalledProcessError:
                time.sleep(.5)
        yield sql, dump, f'mysql+aiomysql://root:{password}@127.0.0.1:{port}/{SOURCE}'
    finally:
        docker('stop', container)
        assert not docker('ps', '-aq', '--filter', f'id={container}').strip()

def queue_command(url, ids, approved=None):
    """仅对演练库使用原清单执行或重入，不能在重放时再次生成核准内容。"""
    args = [sys.executable, '-m', 'app.scripts.interrupt_execution_queue', *ids]
    env = dict(os.environ, JELLYFISH_STORYBOARD_COPY_URL=url)
    with NamedTemporaryFile(mode='w') as plan:
        if approved is None:
            args.append('--plan')
        else:
            plan.write(approved)
            plan.flush()
            args.extend(['--approved', plan.name])
        return subprocess.run(args, env=env, capture_output=True, text=True)


@pytest.mark.skipif(os.getenv('RUN_U04') != '1', reason='requires disposable Docker MySQL')
def test_reflected_defaults():
    """空库、旧版混合排序库和重复升级均须通过，真实默认值漂移仍须被发现。"""
    with rehearsal() as (sql, _, url):
        sql(f'CREATE DATABASE {RESTORE} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
        standard = SOURCE + '_standard'
        sql(f'CREATE DATABASE {standard}')
        for database in (SOURCE, standard, RESTORE):
            env = dict(PATH=os.environ['PATH'], DATABASE_URL=url.replace(SOURCE, database))

            def alembic(*args):
                return subprocess.run([sys.executable, '-m', 'alembic', *args], env=env,
                                      capture_output=True, text=True)

            if database != SOURCE:
                old = alembic('upgrade', '174afba8895d')
                assert not old.returncode, old.stderr
            for _ in range(2):
                upgraded = alembic('upgrade', 'head')
                assert not upgraded.returncode, upgraded.stderr
                checked = alembic('check')
                assert not checked.returncode, checked.stderr[-1200:]
        sql('ALTER TABLE files ALTER COLUMN is_project_cover SET DEFAULT 1', RESTORE)
        changed = alembic('check')
        assert changed.returncode and 'is_project_cover' in changed.stderr + changed.stdout
