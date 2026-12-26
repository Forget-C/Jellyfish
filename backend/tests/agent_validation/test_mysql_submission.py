"""M-01，每个节点使用独立空库。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import os
from uuid import uuid4

import pytest
from sqlalchemy import create_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import passage
from .test_admission import execute
from .test_mysql_edits import wait_locks

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
DRAFT = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
FORMAL = CHAPTER + '/analysis/tasks'


def answer(text):
    return json.dumps(dict(classifications=[passage(text, text[:-1])])), 'stop'


def ordered(client, first, second, *, lose_first=False):
    """等待两个公开请求都进入设置锁队列，再释放事务。"""
    def submit(endpoint, body, drop):
        if drop:
            # 收到状态行后关闭流，不读取受理回执。
            with client.stream('POST', endpoint, json=body, timeout=15) as response:
                assert response.status_code == 201 and not response.is_stream_consumed
                return None
        return client.post(endpoint, json=body, timeout=15)

    url = isolated_mysql_url(os.environ[TARGET_ENV])
    engine = create_engine(url.set(drivername='mysql+pymysql'))
    try:
        with ThreadPoolExecutor(2) as pool:
            with engine.connect() as gate:
                gate.exec_driver_sql("SELECT id FROM model_settings FOR UPDATE")
                futures = []
                for endpoint, body in (first, second):
                    futures.append(pool.submit(submit, endpoint, body, lose_first and not futures))
                    wait_locks(gate, len(futures), 'model_settings', 'default')
            return [future.result() for future in futures]
    finally:
        engine.dispose()


def read(client, path):
    return client.get(path).raise_for_status().json()['data']


@pytest.mark.parametrize('reverse', [False, True])
def test_draft_conflict(reverse):
    body = dict(project_id='project', draft_id=str(uuid4()), raw_text='雨停了。',
                request_id=str(uuid4()), suggestion='核对降雨')
    changes = [dict(raw_text='风停了。'), dict(suggestion='核对天气'), dict(draft_id=str(uuid4()))]
    rounds = []
    with workload(iter(rounds), provider_handler=provider, mysql=True) as (client, _, calls, launch):
        chapter = read(client, CHAPTER)
        worker = launch()
        for index, change in enumerate(changes, 1):
            body.update(draft_id=str(uuid4()), request_id=str(uuid4()))
            winner, loser = (body | change, body) if reverse else (body, body | change)
            rounds.append(answer(winner['raw_text']))
            first, conflict = ordered(client, (DRAFT, winner), (DRAFT, loser))
            assert conflict.status_code == 409, conflict.text
            result = execute(client, worker, first)
            print(index, result['task_id'], result['status'], len(calls))
            assert result['status'] == 'succeeded' and len(calls) == index
            payload = json.dumps(calls[-1]['request'], ensure_ascii=False)
            assert winner['raw_text'] in payload and winner['suggestion'] in payload
            assert client.post(DRAFT, json=loser).status_code == 409
            receipt = client.post(DRAFT, json=winner).json()['data']
            assert receipt['reused'] and receipt['task_id'] == result['task_id']
            assert read(client, '/api/v1/film/tasks/' + result['task_id'] + '/result') == result
            assert result['result']['budget']['operation']['used']['requests'] == 1
            assert read(client, CHAPTER) == chapter


async def check_other_principals(body, path):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from tests.directing.test_access import Team, ProjectAccess
    from tests.directing.test_api import client_for

    class Member(Team):
        async def access_for(self, principal, project_id):
            return self.access if project_id == 'project' else ProjectAccess.NONE

    engine = create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]))
    try:
        policy = Member()
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with client_for(sessions, overrides=policy.overrides()) as client:
            for policy.user, policy.tenant, expected in [('colleague', 'default', 409), ('admin', 'other', 404)]:
                response = await client.post(FORMAL, json=body)
                assert response.status_code == expected, response.text
                assert path.split('/')[-2] not in response.text
                assert (await client.get(path)).status_code == 404
    finally:
        await engine.dispose()


def test_lost_and_retry():
    text = '雨停了。'
    pending = []

    def during_request(_request):
        # 在提供方返回前再重放，核对运行中的公开回执。
        pending.append(client.post(FORMAL, json=body).raise_for_status().json()['data'])
        return answer(text)[0]

    replies = iter([(during_request, 429), (during_request, 'stop')])
    with workload(replies, provider_handler=provider, mysql=True) as (client, _, calls, launch):
        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(client, CHAPTER)['basis_version'])).raise_for_status()
        worker = launch()
        body = dict(request_id=str(uuid4()), suggestion='核对降雨')
        for count in (1, 2):
            _, recovered = ordered(client, (FORMAL, body), (FORMAL, body), lose_first=True)
            receipt = recovered.raise_for_status().json()['data']
            assert receipt['reused']
            task_id = receipt['task_id']
            result = execute(client, worker, recovered)
            assert pending[-1]['reused'] and pending[-1]['task_id'] == task_id
            assert pending[-1]['status'] == 'running'
            assert len(calls) == count
            path = '/api/v1/film/tasks/' + task_id
            print(task_id, result['status'], len(calls))
            assert client.post(FORMAL, json=body).json()['data']['task_id'] == task_id
            if count == 1:
                assert result['status'] == 'failed'
                original, previous = result, path
                body = dict(request_id=str(uuid4()), followup=dict(intent='retry', task_id=task_id))
        assert result['status'] == 'succeeded'
        assert read(client, path + '/status')['retry_of_task_id'] == original['task_id']
        assert result['result']['budget']['operation']['used']['requests'] == 2
        asyncio.run(check_other_principals(body, path + '/result'))
        assert read(client, previous + '/result') == original
        assert read(client, path + '/result') == result
        assert read(client, CHAPTER)['understanding']['events'] == result['result']['events']
        assert [r['http'] for r in calls] == [429, 200]
        assert all('核对降雨' in json.dumps(r['request'], ensure_ascii=False) for r in calls)


@pytest.mark.parametrize('reverse', [False, True])
def test_selection_conflict(reverse):
    text = '雨停了。风停了。'
    start = 4 if reverse else 0
    selected = text[start:start + 4]
    with workload(iter([answer(selected)]), provider_handler=provider, mysql=True) as (client, _, calls, launch):
        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(client, CHAPTER)['basis_version'])).raise_for_status()
        other = CHAPTER.removesuffix('/chapter') + '/other'
        client.post(CHAPTER.removesuffix('/chapter'), json=dict(
            id='other', project_id='project', index=2, title='另一章', raw_text=text)).raise_for_status()
        winner, loser = (other, CHAPTER) if reverse else (CHAPTER, other)
        untouched = read(client, loser)
        body = dict(scope='selection', spans=[dict(start=start, end=start + 4)],
                    request_id=str(uuid4()), basis_version=read(client, winner)['basis_version'])
        endpoint = winner + '/analysis/tasks'
        changed = dict(body, spans=[dict(start=4 - start, end=8 - start)])
        first, conflict = ordered(client, (endpoint, body), (endpoint, changed))
        assert conflict.status_code == 409
        moved = dict(body, basis_version=untouched['basis_version'])
        assert client.post(loser + '/analysis/tasks', json=moved).status_code == 409
        result = execute(client, launch(), first)
        print(winner, result['task_id'], result['status'], len(calls))
        assert result['status'] == 'succeeded' and len(calls) == 1
        assert json.loads(calls[0]['request']['messages'][-1]['content'])['raw_text'] == selected
        assert read(client, winner)['source_classifications'][0]['excerpt'] == selected
        assert client.post(endpoint, json=body).json()['data']['task_id'] == result['task_id']
        assert read(client, loser) == untouched
