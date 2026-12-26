"""按章内原词逐步放宽条件，核对提供方实际收到的经历和阶段依据。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


def test_candidate_context():
    alias = dict(name='林先生', project=True)
    person = dict(name='值夜班的人', project=True)
    night = dict(name='值夜班', project=True, keyword=True)
    trait = dict(name='左眉疤', project=True, keyword=True)
    row = dict(name='值夜班的人', unit=1, excerpt='值夜班的人', reason='有左眉疤', attributes=dict(kind='person'))
    answer = json.dumps(dict(identities=[row], questions=[
        dict(unit=1, excerpt='林先生', reason='两人均可能，需核对称呼场合')]))
    def expand(request):
        named = json.loads(request['messages'][-1]['content'])['results'][0]
        people = {item['name']: item['id'] for item in named['project']['items']}
        return lookup(*(dict(alias, candidate_id=key) for key in [people['林渡'], people['林宁'], str(uuid4())]))[0]

    replies = [lookup(alias, person, night, trait, dict(night, name='未获准')), (expand, 'tool_calls'), (answer, 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        for name, job, speaker, stage, occasion in [
            ('林渡', '工程师', '学徒', '青年', '巡线'), ('林宁', '医生', '病人', '老年', '查房')
        ]:
            attributes = dict(display_name=name, kind='person', aliases=['林先生'], identification=job,
                              experiences=['曾在车站值夜班'], identifying_traits=['左眉疤'], summary='无需提供的简要设定')
            setting = dict(attributes=attributes, alias_conditions=[dict(speaker=speaker, stage=stage, occasion=occasion)])
            created = client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0, **setting,
                role=dict(name='青年', stage='青年', traits=['短发'], evidence='毕业照', confirmation='confirmed')
                if name == '林渡' else None)).raise_for_status().json()['data']
            if name == '林渡':
                client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=1, identity_id=created['id'],
                    **setting, role=dict(name='老年', stage='老年', traits=['手杖'], evidence='退休后拄杖',
                                         confirmation='confirmed'))).raise_for_status()
        original = client.get(PEOPLE).raise_for_status().json()['data']
        accepted = client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='值夜班的人有左眉疤，有人称他林先生。', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4())))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        initial, first, detail = [item['request'] for item in receipts]
        assert '林渡' not in json.dumps(initial, ensure_ascii=False)
        named, missing, history, feature, denied = json.loads(first['messages'][-1]['content'])['results']
        assert missing['project']['status'] == '范围内无匹配'
        assert {item['name']: item['facts'][0]['condition'] for item in named['project']['items']} == {
            '林渡': dict(speaker='学徒', stage='青年', occasion='巡线'),
            '林宁': dict(speaker='病人', stage='老年', occasion='查房')}
        assert denied['project']['status'] == '无权访问'
        for result, value in [(history, '曾在车站值夜班'), (feature, '左眉疤')]:
            assert {i['name'] for i in result['project']['items']} == {'林渡', '林宁'}
            assert all(i['facts'][0]['value'] == value for i in result['project']['items'])
        assert '手杖' not in json.dumps(first, ensure_ascii=False)
        engineer, doctor, invalid = json.loads(detail['messages'][-1]['content'])['results']
        assert invalid['project']['status'] == '引用失效'
        for response, job in [(engineer, '工程师'), (doctor, '医生')]:
            item, = response['project']['items']
            description, = [fact for fact in item['facts'] if fact['field'] == 'identification']
            assert description['value'] == job
            assert description['groups'][0]['sources'][0]['kind'] == 'identity'
            assert any(fact.get('condition', {}).get('speaker') for fact in item['facts'])
        details, = engineer['project']['items']
        assert [(role['stage'], role['traits'], role['evidence']) for role in details['roles']] == [
            ('青年', ['短发'], '毕业照'), ('老年', ['手杖'], '退休后拄杖')]
        assert '手杖' not in str(details['facts']) and '手杖' not in str(doctor)
        assert '无需提供的简要设定' not in json.dumps(detail, ensure_ascii=False)
        reading = task['result']['identity_reading']
        assert reading['questions'][0]['reason'] == '两人均可能，需核对称呼场合'
        assert client.get(PEOPLE).raise_for_status().json()['data'] == original
