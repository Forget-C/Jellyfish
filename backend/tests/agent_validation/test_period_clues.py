"""从正式项目关系按剧情时间查证，使用初判实际收到的身份编号。"""
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


@pytest.mark.parametrize('relation', ['common', 'paths'])
def test_period_clues(relation):
    left, right = [dict(name=name, project=True) for name in ('江涛', '林渡')]

    def expand(request):
        first, second = json.loads(request['messages'][-1]['content'])['results']
        query = dict(left, candidate_id=first['project']['items'][0]['id'],
                     peer_id=second['project']['items'][0]['id'], relation=relation)
        if relation == 'paths':
            return lookup(query, dict(query, simultaneous=True, year_from=4, year_to=9),
                          dict(query, simultaneous=True, year_from=5, year_to=4))[0]
        return lookup(query, dict(query, simultaneous=True),
                      dict(query, simultaneous=True, year_from=4, year_to=5))[0]

    answer = json.dumps(dict(identities=[dict(name='江涛', unit=1, excerpt='江涛', reason='独立行动',
                                              attributes=dict(kind='person'))]))
    replies = [lookup(left, right), (expand, 'tool_calls'), (answer, 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        relations = PEOPLE.replace('story-identities', 'story-relations')

        def create(name, kind='person'):
            return client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind=kind))).raise_for_status().json()['data']['id']

        def connect(a, b, start, end, semantic='member'):
            client.post(relations, json=dict(request_id=str(uuid4()), expected_revision=0, source_id=a,
                target_id=b, semantic=semantic, scope='前传', start_year=start, end_year=end,
                evidence=f'档案 {start} 至 {end}', confirmed_setting=True)).raise_for_status()

        a, b, team = create('江涛'), create('林渡'), create('白队', 'group')
        if relation == 'common':
            connect(a, team, 1, 3)
            connect(a, team, 6, 9)
            connect(b, team, 4, 8)
        else:
            # 有更短的同期路径，但中间身份失去最后一份支持，不能挤掉仍成立的三段路径。
            lost = create('旧队', 'group')
            connect(a, lost, 4, 9)
            connect(b, lost, 4, 9)
            url = PEOPLE.replace('story-identities', 'story-evidence/identity/') + lost
            facts = client.get(url).raise_for_status().json()['data']['items']
            identity = next(row for row in facts if row['field'] == 'identity')
            client.post(url + '/source', json=dict(request_id=str(uuid4()), expected_count=0,
                withdrawn=True, fact_id=identity['id'], source=identity['groups'][0]['sources'][0])).raise_for_status()
            connect(a, b, 1, 3, 'partner')
            connect(a, team, None, None)
            connect(b, team, 4, 8)
            for person, friend, end in [('甲', '乙', 5), ('丙', '丁', 8)]:
                c, d = create(person), create(friend)
                connect(a, c, 3, end, 'partner')
                connect(c, d, 5, 7, 'partner')
                connect(d, b, 6, 9, 'partner')
        original = client.get(relations + '/' + a).raise_for_status().json()['data']
        accepted = client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='江涛问林渡是否曾同时入队。', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4())))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        initial, first, detail = [item['request'] for item in receipts]
        assert '白队' not in json.dumps([initial, first], ensure_ascii=False)
        received = detail['messages'][-1]['content']
        history, together, gap = [r['project'] for r in json.loads(received)['results']]
        assert client.get(relations + '/' + a).raise_for_status().json()['data'] == original
        if relation == 'paths':
            assert [len(path) for path in history['paths']] == [1]
            assert together['periods'] == [dict(year_from=6, year_to=7)]
            assert [len(path) for path in together['paths']] == [3]
            assert set(together['names'].values()) == {'江涛', '林渡', '白队', '丙', '丁'}
            assert [len(path) for path in together['uncertain_paths']] == [2]
            assert gap == dict(status='查询失败')
            return
        assert len(history['items']) == 2
        assert all(pair['time_status'] == 'historical' for pair in history['items'])
        assert [(pair['year_from'], pair['year_to']) for pair in together['items']] == [(6, 8)]
        assert gap['items'] == [] and gap['status'] == '范围内无匹配'
