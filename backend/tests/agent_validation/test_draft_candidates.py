"""通过首次草稿任务和受控提供方实收核对同名项目候选。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


def test_first_draft_candidates():
    question = dict(name='林先生', project=True)
    row = dict(name='林先生', unit=1, excerpt='林先生', reason='正在招手', attributes=dict(kind='person'))
    answer = (json.dumps(dict(identities=[row])), 'stop')
    replies = [lookup(question, dict(name='招手', project=True), dict(name='老林', project=True)), answer, answer, lookup(question), answer]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        people = []
        for name, speaker in [('林渡', '学徒'), ('林宁', '病人')]:
            person = client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind='person', aliases=['林先生', '老林']),
                alias_conditions=[dict(speaker=speaker), dict(speaker='同事')])).raise_for_status().json()['data']
            people.append(person)
        owner, peer = people
        evidence = PEOPLE.replace('story-identities', 'story-evidence/identity/') + owner['id']
        fact = client.get(evidence).raise_for_status().json()['data']['items'][0]
        for count, action in enumerate(['distinct', 'exclude']):
            client.post(evidence + '/review', json=dict(
                request_id=str(uuid4()), fact_id=fact['id'], action=action, expected_count=count,
                peer_id=peer['id'] if not count else None, reason='同名两人', scope='项目设定')).raise_for_status()
        client.post('/api/v1/studio/chapters', json=dict(
            id='other', project_id='project', index=2, title='另一章', raw_text='别章不发的全文', summary='别章不发的旧摘要'
        )).raise_for_status()
        original = client.get(PEOPLE).raise_for_status().json()['data']
        worker = launch()

        def analyze(project_id):
            draft_id = str(uuid4())
            accepted = client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=dict(
                project_id=project_id, raw_text='林先生正在招手。有人喊老林。', draft_id=draft_id,
                scope='identity_reading', request_id=str(uuid4())))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded', task
            assert client.get('/api/v1/studio/chapters/' + draft_id).status_code == 404
            return task['result']['identity_reading']

        reading = analyze('project')
        assert reading['identities'][0]['name'] == '林先生'
        initial, feedback = [item['request'] for item in receipts]
        assert not any(name in json.dumps(initial, ensure_ascii=False) for name in ('林渡', '林宁', '学徒', '病人', '别章不发', '同名两人'))
        found, missing, alternate = json.loads(feedback['messages'][-1]['content'])['results']
        assert missing['project']['status'] == '范围内无匹配'
        assert sorted((item['name'], item['facts'][0]['condition']['speaker'])
                      for item in found['project']['items']) == [('林宁', '病人'), ('林渡', '学徒')]
        assert client.get(PEOPLE).raise_for_status().json()['data'] == original
        payload = json.loads(initial['messages'][-1]['content'])
        assert payload['project_lookup_allowed'] is True
        assert not payload['identities'] and not payload.get('previous')
        assert 'identity_clues' in [tool['function']['name'] for tool in initial['tools']]

        for result in (found, alternate):
            by_id = {item['id']: item for item in result['project']['items']}
            assert by_id[owner['id']]['exclusion']['reason'] == '同名两人'
            assert by_id[peer['id']]['distinct_from'] == [owner['id']]
            assert 'exclusion' not in by_id[peer['id']]
        assert not analyze('project').get('project_checks')
        assert len(receipts) == 3
        client.post('/api/v1/studio/projects', json=dict(id='empty', name='空项目', style='真人都市')).raise_for_status()
        empty_url = PEOPLE.replace('/project/', '/empty/')
        before = client.get(empty_url).raise_for_status().json()['data']
        assert not analyze('empty').get('project_checks')
        assert client.get(empty_url).raise_for_status().json()['data'] == before
        empty, = json.loads(receipts[-1]['request']['messages'][-1]['content'])['results']
        assert empty['project']['status'] == '资料未建立'
        assert client.get(PEOPLE).raise_for_status().json()['data'] == original
