"""公开剧情事实任务在真实 Worker 进程中断后的回执与恢复。"""
from contextlib import contextmanager
from hashlib import sha256
import json
from threading import Event
from uuid import uuid4

import pytest

from tests.simplification_baseline import stop, wait_for, workload
from .controlled import CHAPTER, provider
from .test_admission import execute
from .test_owner_correction import call, feedback


@pytest.mark.parametrize('interrupt', [None, 'call-1', 'return-1', 'call-2', 'return-2', 'call-3', 'return-3', 'adopted',
                                       'unknown', 'cancel', 'withdrawn', 'changed', 'manual', 'counter'])
def test_resume_facts(interrupt):
    check_resume_facts(interrupt)


def check_resume_facts(interrupt, *, mysql=False, request_limit=3):
    text = '阿旧出场。灯亮。门开。'

    def event(word):
        return dict(start=text.index(word), excerpt=word, action=word, nature='实际发生',
                    layer='现实', story_time='待定', audience='可见', participants=[])

    replies = [
        (json.dumps(dict(classifications=[dict(excerpt=text, category='剧情正文')])), 'stop'),
        (json.dumps(dict(identities=[dict(unit=1, name='阿旧', excerpt='阿旧', reason='直接出现',
                                          attributes=dict(kind='person'))])), 'stop'),
        (call('submit_facts', body=json.dumps(dict(events=[event('灯亮')]))), 'tool_calls'),
        (call('search_source', query='门开'), 'tool_calls'),
        (json.dumps(dict(events=[event('门开')], no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])), 'stop'),
    ]
    options = {}
    handler = provider
    if mysql:
        from .test_mysql_budget import from_source, measured

        def search(request):
            assert feedback(request, 'submit_facts')['candidates']['events'] == 1
            return call('search_source', query='门开')

        def complete(request):
            hit, = feedback(request, 'search_source')['matches']
            assert hit['excerpt'] == '门开' and hit['start'] == 8 and hit['reference']
            return conclusion

        conclusion, _ = replies[-1]
        replies = [(from_source(text, reply), delivery) for reply, delivery in replies[:3]]
        replies.extend([(search, 'tool_calls'), (complete, 'stop')])
        handler = measured
        options['tighten'] = json.dumps({'operation': {'requests': request_limit}})
    with workload(iter(replies), worker_env=options, mysql=mysql, provider_handler=handler) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def submit(body):
            return client.post(CHAPTER + '/analysis/tasks', json=body)

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read()['basis_version'])).raise_for_status()
        first = launch()
        followup = {}
        for scope in ('classification', 'identity_reading'):
            task = execute(client, first, submit(dict(scope=scope, request_id=str(uuid4()),
                                                       basis_version=read()['basis_version'], **followup)))
            assert task['status'] == 'succeeded'
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
        stop(first)
        identity_receipt = task
        before = read()
        body = dict(scope='story_facts', request_id=str(uuid4()), basis_version=before['basis_version'], **followup)
        accepted = submit(body)
        task_id = accepted.raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + task_id
        if interrupt in ('unknown', 'cancel'):
            release = Event()
            answer, delivery = replies[-1]

            def hold(request):
                release.wait(30)
                return answer(request) if callable(answer) else answer

            replies[-1] = (hold, delivery)
            worker = launch()
            try:
                wait_for(worker, lambda: len(receipts) == 5)
                if interrupt == 'unknown':
                    worker.kill()
                    worker.wait(timeout=10)
                    worker = launch()
                else:
                    client.post(path + '/cancel', json={}).raise_for_status()
            finally:
                release.set()
            wait_for(worker, lambda: client.get(path + '/status').json()['data']['status'] in {'failed', 'cancelled'})
            task = client.get(path + '/result').raise_for_status().json()['data']
            if interrupt == 'unknown':
                assert task['status'] == 'failed' and '重复计费' in task['error']
            else:
                assert task['status'] == 'cancelled'
            assert submit(body).raise_for_status().json()['data']['task_id'] == task_id
            retry = submit(dict(body, request_id=str(uuid4()), followup=dict(task_id=task_id, intent='retry')))
            reason = '重复计费' if interrupt == 'unknown' else '撤回授权'
            assert retry.status_code == 409 and reason in retry.text, retry.text
            if mysql:
                print(task_id, task['result']['budget'])
                for layer in ('task', 'operation'):
                    view = task['result']['budget'][layer]
                    assert view['used']['requests'] == 3 and view['used']['tools'] == 2
                    assert view['settled']['input'] == 480 and view['settled']['output'] == 150
                    assert view['reserved'] == view['unknown'] and view['unknown']['input'] > 0
                    assert view['unknown']['output'] > 0
            assert len(receipts) == 5 and read() == before
            return
        if interrupt in ('withdrawn', 'manual', 'changed', 'counter'):
            assert launch(interrupt='call-3').wait(timeout=45) == 81
            if interrupt == 'withdrawn':
                task = execute(client, launch(interrupt='withdrawn'), accepted)
                assert task['error_code'] == 'task_access_denied', task
            else:
                manual = dict(id='old', name='阿旧', excerpt='阿旧', start=0, end=2, mentioned_only=False, source='manual')
                change = dict(raw_text='灯未亮。') if interrupt == 'changed' else dict(source_identities=[manual])
                if interrupt == 'counter':
                    change = dict(source_explanations=[dict(
                        id='correction', policy_version=2, excerpt='', text='门开是阿旧想象中的情景，实际未开门。',
                        source_version=sha256(text.encode()).hexdigest())])
                client.patch(CHAPTER, json=dict(expected_basis_version=before['basis_version'], **change)).raise_for_status()
                before = read()
                task = execute(client, launch(), accepted)
                assert task['status'] == 'failed' and '依据' in task['error']
            if interrupt in ('changed', 'withdrawn'):
                prior = client.get('/api/v1/film/tasks/' + identity_receipt['task_id'] + '/result').raise_for_status().json()['data']
                assert prior == identity_receipt
                assert client.get(path + '/result').raise_for_status().json()['data'] == task
            assert len(receipts) == 4 and read() == before
            return
        if interrupt:
            adopted = interrupt == 'adopted'
            assert launch(interrupt=interrupt).wait(timeout=45) == (82 if adopted else 81)
            assert len(receipts) == (5 if adopted else 2 + int(interrupt[-1]) - int(interrupt.startswith('call')))
            if not adopted:
                assert read() == before
            assert submit(body).raise_for_status().json()['data']['task_id'] == task_id
        worker = launch()
        task = execute(client, worker, accepted)
        if mysql:
            print(task_id, task['result']['budget'])
            for layer in ('task', 'operation'):
                view = task['result']['budget'][layer]
                expected = min(request_limit, 3)
                assert view['settled']['requests'] == expected
                assert view['settled']['input'] == 240 * expected and view['settled']['output'] == 75 * expected
                assert view['remaining']['requests'] == view['limits']['requests'] - expected
                assert view['reserved'] == view['unknown'] == dict(input=0, output=0)
            if request_limit == 2:
                assert task['status'] == 'failed' and task['error'] == '操作总预算：模型请求次数已达上限', task
                assert len(receipts) == 4 and read() == before
                return
        assert task['status'] == 'succeeded', task
        result = task['result']
        assert result['goal'] == dict(complete=True, adopted_events=[[5, 7], [8, 10]])
        after = read()
        assert [row['action'] for row in after['understanding']['events']] == ['灯亮', '门开']
        assert feedback(receipts[3]['request'], 'submit_facts')['candidates']['events'] == 1
        assert feedback(receipts[4]['request'], 'search_source')['matches']
        used = result['budget']['task']['used']
        assert (used['requests'], used['tools']) == (3, 2)
        assert execute(client, worker, submit(body))['result'] == result
        assert submit(dict(body, suggestion='改变判断')).status_code == 409
        assert len(receipts) == 5 and read() == after


@contextmanager
def reference_chapter(*, mysql=False):
    text = '林渡看向周宁。\n他离开。'
    names = ('林渡', '周宁')
    replies = [(json.dumps(dict(classifications=[dict(excerpt=line, category='剧情正文')
                                                 for line in text.splitlines()])), 'stop'),
               (json.dumps(dict(identities=[dict(unit=1, name=name, excerpt=name, reason='直接出现',
                                                 attributes=dict(kind='person')) for name in names])), 'stop')]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider, mysql=mysql) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        followup = {}

        def submit(scope):
            return client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **followup))

        for scope in ('classification', 'identity_reading', 'references'):
            if scope == 'references':
                first = task['result']['identity_reading']['identities'][0]['id']
                ref = dict(excerpt='他', occurrence=1, targets=[first], role='主体', reason='承接前句',
                           certainty='已确定', evidence=['林渡看向周宁'])
                replies.append((json.dumps(dict(references=[ref])), 'stop'))
            task = execute(client, worker, submit(scope))
            assert task['status'] == 'succeeded', task
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
        assert read()['understanding']['references'][0]['targets'] == [first]
        person = dict(id='zhou', name='周宁', excerpt='周宁', start=4, end=6, mentioned_only=False, source='manual',
                      references=[dict(start=8, end=9, excerpt='他', targets=['zhou'])])
        yield client, receipts, worker, launch, read, submit, replies, person, first


def test_redirected_subject_stops_resume_after_lookup():
    with reference_chapter() as (client, receipts, worker, launch, read, submit, replies, person, _):
        stop(worker)
        replies.append((call('search_source', query='他'), 'tool_calls'))
        accepted = submit('story_facts').raise_for_status()
        assert launch(interrupt='call-2').wait(timeout=45) == 81
        client.patch(CHAPTER, json=dict(source_identities=[person],
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        before = read()
        assert before['source_identities'][0]['references'][0]['targets'] == ['zhou']
        assert not before['understanding'].get('references')
        task = execute(client, launch(), accepted)
        assert task['status'] == 'failed' and '依据' in task['error'], task
        assert len(receipts) == 4 and read() == before


@pytest.mark.parametrize('resume', [True, False])
def test_fact_draft_rechecks_inherited_clues(resume):
    from .test_identity_clues import lookup

    raw = '医生走进诊室。'
    note = '医生名叫林渡。'
    url = '/api/v1/studio/chapters'
    draft_id = str(uuid4())
    row = dict(unit=1, name='林渡', excerpt='医生', reason=note, attributes=dict(kind='person'))
    replies = [(json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')])), 'stop'),
               lookup(dict(name='医生', project=True, summary_index=2)),
               (json.dumps(dict(identities=[row])), 'stop')]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        source = client.post(url, json=dict(id='other', project_id='project', index=2, title='前情',
                             summary=note, raw_text='资料正文')).raise_for_status().json()['data']
        body = dict(project_id='project', raw_text=raw, draft_id=draft_id)

        def submit(scope):
            return client.post(url + '/drafts/analysis/tasks', json=dict(body, scope=scope, request_id=str(uuid4())))

        worker = launch()
        for scope in ('classification', 'identity_reading'):
            previous = execute(client, worker, submit(scope))
            assert previous['status'] == 'succeeded', previous
            body.update(previous_task_id=previous['task_id'], source_classifications=previous['result']['classifications'],
                        followup=dict(task_id=previous['task_id'], intent='reanalyze_with_new_budget'))
        identity = previous['result']['identity_reading']['identities'][0]
        event = dict(start=0, excerpt=raw, action='走进', nature='实际发生', layer='现实', story_time='待定',
                     audience='可见', participants=[dict(start=0, excerpt='医生', identity_id=identity['id'], role='主体')])
        if resume:
            stop(worker)
            replies.append((call('search_source', query='走进'), 'tool_calls'))
        replies.append((json.dumps(dict(events=[event])), 'stop'))
        accepted = submit('story_facts')
        if resume:
            assert launch(interrupt='return-1').wait(timeout=45) == 81
        else:
            result = execute(client, worker, accepted)
            assert result['status'] == 'succeeded', result
            assert result['result']['events'][0]['action'] == '走进'
        client.patch(url + '/other', json=dict(summary='医生名叫林宁。',
                     expected_basis_version=source['basis_version'])).raise_for_status()
        if resume:
            task = execute(client, launch(), accepted)
            assert task['status'] == 'failed', task
        else:
            create = dict(project_id='project', raw_text=raw, id=draft_id, index=3, title='诊室',
                          source_classifications=body['source_classifications'],
                          draft_analysis=dict(task_id=result['task_id'], draft_id=draft_id))
            response = client.post(url, json=create)
            assert response.status_code == 409 and '身份查证依据' in response.text
        assert len(receipts) == 4
        assert client.get(url + '/' + draft_id).status_code == 404
