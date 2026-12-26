"""同一公开任务在查证后接管，沿短编号反序读回身份、关系及出处。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import wait_for, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_identity_corrections import correction_sample
from .test_mysql_budget import measured


def test_resume_reordered_clues():
    resume_clues(withdrawn=False)


def test_revoked_clue_takeover():
    """第一批短编号送达后撤权，恢复不能按旧短编号再发出详情。"""
    resume_clues(withdrawn=True)


def resume_clues(*, withdrawn):
    queries = [dict(name=name, project=True) for name in ('林渡', '江涛')]

    def expand(request):
        first, second = json.loads(request['messages'][-1]['content'])['results']
        refs = first.get('refs', {})
        person = next((key for key in refs if key.startswith('P')), 'missing')
        source = next((key for key in refs if key.startswith('S')), 'missing')
        peer = next((key for key in second.get('refs', {}) if key.startswith('P')), 'missing')
        return lookup(*reversed(queries), dict(queries[0], candidate_id=person),
                      dict(queries[0], candidate_id=person, peer_id=peer, relation='direct'),
                      dict(queries[0], source_id=source))[0]

    answer = json.dumps(dict(identities=[dict(name=q['name'], unit=1, excerpt=q['name'], reason='直接出现',
                                              attributes=dict(kind='person')) for q in queries]))
    replies = [lookup(*queries), (expand, 'tool_calls'), (answer, 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        people = [client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0, attributes=dict(
            display_name=q['name'], kind='person', identification='白队成员'))).raise_for_status().json()['data']
                  for q in queries]
        relation = client.post(PEOPLE.replace('story-identities', 'story-relations'), json=dict(
            request_id=str(uuid4()), expected_revision=0, source_id=people[0]['id'], target_id=people[1]['id'],
            semantic='partner', scope='前传', evidence='同事联名信', confirmed_setting=True)).raise_for_status().json()['data']
        version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
        saved = client.patch(CHAPTER, json=dict(raw_text='林渡见到江涛。', expected_basis_version=version))
        body = dict(request_id=str(uuid4()), scope='identity_reading',
                    basis_version=saved.raise_for_status().json()['data']['basis_version'])
        before = client.get(CHAPTER).raise_for_status().json()['data']
        accepted = client.post(CHAPTER + '/analysis/tasks', json=body).raise_for_status()
        assert launch(interrupt='return-2').wait(timeout=45) == 81
        assert len(receipts) == 2
        if withdrawn:
            task = execute(client, launch(interrupt='withdrawn'), accepted)
            assert task['error_code'] == 'task_access_denied', task
            assert len(receipts) == 2
            assert '白队成员' not in json.dumps(task, ensure_ascii=False)
            assert client.get(CHAPTER).raise_for_status().json()['data'] == before
            return
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == 3
        first, second = json.loads(receipts[1]['request']['messages'][-1]['content'])['results']
        again, original, detail, edge, source = json.loads(receipts[2]['request']['messages'][-1]['content'])['results']
        assert again['project']['status'] == original['project']['status'] == '已提供'
        assert again['refs'] == second['refs'] and original['refs'] == first['refs']
        assert detail['project']['items'][0]['id'] == people[0]['id']
        assert '白队成员' in str(detail)
        assert edge['project']['items'][0]['id'] == relation['id']
        assert [value for key, value in edge['refs'].items() if key.startswith('R')] == [relation['id']]
        assert source['project']['source']['name'] == '林渡'
        assert source['refs'].items() <= first['refs'].items()
        for layer in ('task', 'operation'):
            view = task['result']['budget'][layer]
            assert view['settled']['requests'] == 3
            assert view['used']['tools'] == 2
        assert client.post(CHAPTER + '/analysis/tasks', json=body).json()['data']['task_id'] == task['task_id']


def test_limited_paths_and_scoped_pages():
    left, right = [dict(name=name, project=True) for name in ('林渡', '江涛')]
    group = dict(name='队员', project=True)
    page = {}

    def expand(request):
        first, second, members = json.loads(request['messages'][-1]['content'])['results']
        assert members['project']['status'] == '仍有剩余'
        page.update(group, cursor=members['project']['next_cursor'])
        path = dict(left, candidate_id=first['project']['items'][0]['id'],
                    peer_id=second['project']['items'][0]['id'], relation='paths')
        return lookup(path, path, page, dict(page, name='林渡'))[0]

    answer = json.dumps(dict(identities=[dict(name='林渡', unit=1, excerpt='林渡', reason='直接出现',
                                              attributes=dict(kind='person'))]))
    replies = [lookup(left, right, group), (expand, 'tool_calls'), (answer, 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        worker = launch()

        def run():
            accepted = client.post(CHAPTER.rsplit('/', 1)[0] + '/drafts/analysis/tasks', json=dict(
                draft_id=str(uuid4()), project_id='project', raw_text='林渡与江涛的队员。', request_id=str(uuid4()),
                scope='identity_reading'))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded', task.get('error')
            return [r['project'] for r in json.loads(receipts[-1]['request']['messages'][-1]['content'])['results']]

        def create(name, aliases):
            return client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind='person', aliases=aliases))).raise_for_status().json()['data']['id']

        a, b = create('林渡', []), create('江涛', [])
        members = [create(f'成员{n}', ['队员']) for n in range(6)]
        for person in members[:4]:
            for target in (a, b):
                client.post(PEOPLE.replace('story-identities', 'story-relations'), json=dict(
                    request_id=str(uuid4()), expected_revision=0, source_id=person, target_id=target,
                    semantic='partner', scope='前传', evidence='名单', confirmed_setting=True)).raise_for_status()
        paths, repeated, last, changed = run()
        assert paths['status'] == '触限' and paths['reason'] == 'paths' and len(paths['paths']) == 3
        assert repeated == dict(status='已提供', original_status='触限')
        assert last['status'] == '完整' and len(last['items']) == 1
        assert changed == dict(status='引用失效')
        replies.extend([lookup(page), (answer, 'stop')])
        assert run() == [dict(status='引用失效')]


def test_resend_after_context_reduction():
    raw, replies = correction_sample('tool')
    question = dict(name='黑衣人', project=True)
    replies[1] = lookup(question)
    replies.insert(0, lookup(question))
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0, attributes=dict(
            display_name='匿名访客', aliases=['黑衣人'], kind='person'))).raise_for_status()
        version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
        saved = client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=version))
        endpoint = CHAPTER + '/analysis/tasks'
        accepted = client.post(endpoint, json=dict(request_id=str(uuid4()), scope='identity_reading', interactive=True,
            basis_version=saved.raise_for_status().json()['data']['basis_version'])).raise_for_status()
        task_id = accepted.json()['data']['task_id']
        path = '/api/v1/film/tasks/' + task_id
        worker = launch()
        wait_for(worker, lambda: client.get(path + '/status').json()['data']['stage']
                 in ('awaiting_source_answer', 'finished'))
        paused = client.get(path + '/result').raise_for_status().json()['data']['result']
        assert len(receipts) == 3 and paused['pending']['resource'] == 'requests'
        assert '匿名访客' not in json.dumps(receipts[2]['request'], ensure_ascii=False)
        decision = dict(task_id=task_id, question_id=paused['pending']['id'], action='extend', amount=1)
        client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision)).raise_for_status()
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == 4
        initial, replay = [json.loads(receipts[n]['request']['messages'][-1]['content'])['results'][0]
                           for n in (1, 3)]
        assert initial['project']['items'][0]['name'] == '匿名访客'
        assert replay['project'] == initial['project'] and replay['refs'] == initial['refs']
        for layer in ('task', 'operation'):
            used = task['result']['budget'][layer]['used']
            assert (used['requests'], used['tools']) == (4, 2)
        assert task['result']['applied'] and len(task['result']['identity_reading']['corrections']) == 1
