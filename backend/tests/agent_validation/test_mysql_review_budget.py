"""T18、T28 在归属核对尚未返回时用另一份草稿请求大纲。"""
import json
import os
from threading import Event
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import stop, wait_for, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_mysql_budget import measured

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
DRAFTS = '/api/v1/studio/chapters/drafts/analysis/tasks'


@pytest.mark.parametrize('limit,restart', [
    (1, None), (2, None), (3, None), (2, 'known'), (2, 'unknown'),
])
def test_review_budget(limit, restart):
    last = '阿旧拥有怀表。'
    raw = '灯亮。' + last
    light = dict(start=0, excerpt='灯亮。', action='灯亮。', nature='实际发生',
                 layer='现实', story_time='待定', audience='可见', participants=[])
    replies = [(json.dumps(value), 'stop') for value in (
        dict(classifications=[dict(excerpt=raw, category='剧情正文')]),
        dict(identities=[dict(unit=1, name=name, excerpt=name, reason='直接出现', attributes=dict(kind=kind))
                         for name, kind in [('阿旧', 'person'), ('怀表', 'object')]]),
        dict(events=[light, dict(light, start=3, excerpt=last, action=last)]))]
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps({'operation': {'requests': limit}})}
    with workload(iter(replies), worker_env=options, provider_handler=measured, mysql=True,
                  candidate_requests=3, variant='C', shared_drafts=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        first = launch()
        followup = {}
        for scope in ('classification', 'identity_reading', 'story_facts'):
            task = execute(client, first, client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=get(CHAPTER)['basis_version'], **followup)))
            assert task['status'] == 'succeeded', task['error']
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
        stop(first)
        before = get(CHAPTER)
        facts = before['understanding']
        ids = {row['name']: row['id'] for row in facts['identity_reading']['identities']}
        claim = dict(code='owns', source=ids['阿旧'], target=ids['怀表'], start=3, excerpt=last, scope='现实')
        release = Event()

        def propose(request):
            assert json.loads(request['messages'][-1]['content'])['raw_text'] == raw
            if limit == 1:
                assert release.wait(45)
            return json.dumps(dict(events=[light], relations=[claim]))

        def review(request):
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['review_objects'] == [ids['怀表']] and payload['raw_text'][3:] == last
            assert release.wait(45)
            return json.dumps(dict(findings=[dict(claim=claim, kind='客观归属', reason='后段明示', counter=[])]))

        def summarize(request):
            assert json.loads(request['messages'][-1]['content'])['events'] == facts['events']
            return json.dumps(dict(summary='灯亮了。', events=[1]))

        replies.extend([(propose, 'stop'), (review, 'stop'), (summarize, 'stop')])

        def draft(scope):
            return dict(project_id='project', chapter_id='chapter', draft_id=str(uuid4()), raw_text=raw,
                        scope=scope, request_id=str(uuid4()), source_classifications=facts['classifications'])

        def submit(body):
            accepted = client.post(DRAFTS, json=body)
            assert accepted.is_success, accepted.text
            return '/api/v1/film/tasks/' + accepted.json()['data']['task_id']

        story, outline = draft('story_facts'), draft('outline')
        story_path = submit(story)
        if restart == 'known':
            # 初判已有回执，第二次模型调用尚未发出。接管者需沿用第一次结果。
            assert launch(interrupt='call-2').wait(timeout=45) == 81
            assert len(receipts) == 4 and submit(story) == story_path
        worker = launch()
        sent = min(limit, 2)
        try:
            # 提供方保持上一请求未决，直到大纲任务已有终态且完成一次重放。
            wait_for(worker, lambda: len(receipts) == 3 + sent)
            held = receipts[-1]
            outline_path = submit(outline)
            wait_for(worker, lambda: get(outline_path + '/status')['status'] in ('failed', 'succeeded'))
            other = get(outline_path + '/result')
            if limit == 3:
                assert other['status'] == 'succeeded', other['error']
                assert other['result']['outline']['summary'] == '灯亮了。'
            else:
                assert other['status'] == 'failed' and '模型请求次数' in other['error']
            assert 'response' not in held and get(CHAPTER) == before
            pending = other['result']['budget']['operation']
            assert pending['reserved']['input'] > 0
            assert pending['reserved']['output'] == 65536 - 75 * (sent - 1)
            assert pending['settled']['input'] == 240 * (limit - 1)
            assert pending['settled']['output'] == 75 * (limit - 1)
            assert submit(story) == story_path and submit(outline) == outline_path
            if restart == 'unknown':
                worker.kill()
                worker.wait(timeout=10)
                worker = launch()
        finally:
            release.set()
        wait_for(worker, lambda: get(story_path + '/status')['status'] in ('failed', 'succeeded'))
        checked = get(story_path + '/result')
        operation = checked['result']['budget']['operation']
        if restart == 'unknown':
            assert checked['status'] == 'failed' and '重复计费' in checked['error']
            retry = dict(story, request_id=str(uuid4()), followup=dict(task_id=checked['task_id'], intent='retry'))
            rejected = client.post(DRAFTS, json=retry)
            assert rejected.status_code == 409 and '重复计费' in rejected.text
            for view in (operation, checked['result']['budget']['task']):
                assert view['unknown'] == view['reserved'] == pending['reserved']
                assert view['settled']['input'] == 240 and view['settled']['output'] == 75
        else:
            assert checked['status'] == 'succeeded', checked['error']
            assert checked['result']['goal']['complete'] == (limit > 1)
            assert operation['reserved'] == dict(input=0, output=0)
            assert operation['settled']['input'] == limit * 240
            assert operation['settled']['output'] == limit * 75
        for result, count, corrections in [(checked, sent, sent - 1), (other, limit - sent, 0)]:
            budget = result['result']['budget']
            for view, requests, rounds in [(budget['operation'], limit, sent - 1), (budget['task'], count, corrections)]:
                assert view['used']['requests'] == requests
                assert view['used']['tools'] == 0 and view['used']['corrections'] == rounds
                for key in ('requests', 'tools', 'corrections', 'input', 'output'):
                    assert view['remaining'][key] == view['limits'][key] - view['used'][key]
        assert submit(story) == story_path and submit(outline) == outline_path
        assert get(story_path + '/result') == checked and get(outline_path + '/result') == other
        assert len(receipts) == 3 + limit and get(CHAPTER) == before
