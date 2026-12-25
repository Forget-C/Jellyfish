"""受控提供方只从实收候选出发，沿两条不同关系路径辨认无名同事。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from tests.test_story_withdrawal_mysql import toggle
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


def test_relation_clues():
    team = dict(name='白队', project=True)
    known = dict(name='江涛', project=True)

    def expand(request):
        first, second = json.loads(request['messages'][-1]['content'])['results']
        start = first['project']['items'][0]['id']
        end = second['project']['items'][0]['id']
        return lookup(dict(known, relation='direct', candidate_id=start),
                      dict(known, relation='common', candidate_id=start, peer_id=end),
                      dict(known, relation='paths', candidate_id=start, peer_id=end),
                      dict(team, relation='paths', candidate_id=end, peer_id=start),
                      dict(known, relation='direct', candidate_id=hidden))[0]

    answer = json.dumps(dict(identities=[dict(name='同事', unit=1, excerpt='同事', reason='独立行动',
                                              attributes=dict(kind='person'))],
                             questions=[dict(unit=1, excerpt='同事', reason='多条线索，不确定是哪位队员')]))
    replies = [lookup(known, team), (expand, 'tool_calls'), (answer, 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        relations = PEOPLE.replace('story-identities', 'story-relations')

        def create(name, kind='person'):
            return client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind=kind))).raise_for_status().json()['data']['id']

        def connect(left, right, semantic, evidence, confirmed=True):
            return client.post(relations, json=dict(request_id=str(uuid4()), expected_revision=0, source_id=left,
                target_id=right, semantic=semantic, scope='前传', evidence=evidence, confirmed_setting=confirmed))

        start, end = create('江涛'), create('白队', 'group')
        hidden = create('未获准的起点')
        workers = {create('林渡'), create('白舟')}
        inactive = create('失效队员')
        for person in [*workers, inactive]:
            connect(start, person, 'partner', '同事联名信').raise_for_status()
            connect(person, end, 'member', '队员册').raise_for_status()
        assert connect(start, end, 'member', '待定捷径', False).status_code == 422
        url = PEOPLE.replace('story-identities', 'story-evidence/identity/') + inactive
        fact = client.get(url).raise_for_status().json()['data']['items'][0]
        client.post(url + '/source', json=toggle(fact)).raise_for_status()
        blocked = connect(start, end, 'member', '争议捷径').raise_for_status().json()['data']
        url = PEOPLE.replace('story-identities', 'story-evidence/relation/') + blocked['id']
        fact = client.get(url).raise_for_status().json()['data']['items'][0]
        client.post(url + '/review', json=dict(request_id=str(uuid4()), fact_id=fact['id'], action='conflict',
            reason='入队名单有误', scope='前传', expected_count=0)).raise_for_status()
        original = client.get(relations + '/' + start).raise_for_status().json()['data']
        accepted = client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='江涛的同事走进白队。', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4())))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        initial, first, detail = [item['request'] for item in receipts]
        assert '林渡' not in json.dumps([initial, first], ensure_ascii=False)
        received = detail['messages'][-1]['content']
        assert '失效队员' not in received and '待定捷径' not in received and '争议捷径' not in received
        direct, common, forward, backward, denied = [r['project'] for r in json.loads(received)['results']]
        assert denied == dict(status='无权访问')
        assert {edge['evidence'] for edge in direct['items']} == {'同事联名信'}
        assert {pair['neighbor'] for pair in common['items']} == workers
        assert {common['names'][key] for key in workers} == {'林渡', '白舟'}
        paths = forward['paths']
        assert len(paths) == 2 and all(len(path) == 2 for path in paths)
        assert all(path[1]['relation']['evidence'] == '队员册' for path in paths)
        for result in [forward, backward]:
            assert result['clue_only']
        def readings(result):
            return {step['relation']['id']: step['reverse'] for path in result['paths'] for step in path}
        assert len(readings(forward)) == 4
        assert readings(forward) == {key: not value for key, value in readings(backward).items()}
        assert client.get(relations + '/' + start).raise_for_status().json()['data'] == original
