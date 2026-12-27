"""受控提供方只决定模型响应，核对实收、任务回执及实际章节采用。"""
import json
from hashlib import sha256
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider, task_cap
from .test_admission import execute


@pytest.mark.parametrize('request_cap', [None, 2])
def test_first_identity_reading(request_cap):
    assert not (BACKEND / '.env').exists()
    lines = ['镜号\t动作', '01\t医生不能露脸。', '注：医生戴帽。', '场记：医生就是林渡。']
    reply = dict(identities=[dict(unit=4, excerpt='医生就是林渡', name='林渡',
                              attributes=dict(kind='person'), reason='场记明示医生的姓名')])
    with workload(iter([(json.dumps(reply, ensure_ascii=False), 'stop')]),
                  worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        text = '\n'.join(lines)
        version = sha256(text.encode()).hexdigest()
        notes = [dict(id='setting', source_version=version, policy_version=2, text='背景是医院夜班。'),
                 dict(id='doctor', source_version=version, policy_version=2, text='医生是化名。'),
                 dict(id='stale', source_version='', policy_version=2, text='未采用')]
        client.patch(CHAPTER, json=dict(raw_text=text, source_explanations=notes,
                                       expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        assert accepted.is_success, accepted.text
        task = execute(client, launch(), accepted)
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        assert task['status'] == 'succeeded', task
        assert len(receipts) == 1
        payload = json.loads(receipts[0]['request']['messages'][-1]['content'])
        assert payload['units'] == [dict(unit=i, text=text) for i, text in enumerate(lines, 1)]
        assert [r['text'] for r in payload['explanations']] == ['背景是医院夜班。', '医生是化名。']
        assert not payload['identities'] and 'raw_text' not in payload
        saved = read()
        assert not saved['source_identities'] and not saved['source_classifications']
        reading = saved['understanding']['identity_reading']
        assert reading == task['result']['identity_reading'] and task['result']['applied']
        row, = reading['identities']
        assert row['source'] == 'automatic' and row['id'] and row['name'] == '林渡'
        assert row['attributes']['kind'] == 'person' and row['reason'] == '场记明示医生的姓名'
        assert saved['raw_text'][row['start']:row['end']] == '医生就是林渡'


def test_exclusions_and_evidenced_empty():
    assert not (BACKEND / '.env').exists()
    raw = '页码\n秘密\n空镜。'
    reply = dict(identities=[], empty=[dict(unit=1, excerpt='空镜。', reason='只有拍法要求，无需独立追踪的对象')])
    call = dict(type='function', id='read', function=dict(name='search_source', arguments=json.dumps(dict(query='空镜'))))
    with workload(iter([([call], 'tool_calls'), (json.dumps(reply, ensure_ascii=False), 'stop')]),
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        rows = [dict(id='page', category='文档信息', start=0, end=2, excerpt='页码'),
                dict(id='hide', category='剧情正文', start=3, end=5, excerpt='秘密', exclude=['故事身份']),
                dict(id='keep', category='拍摄要求', start=6, end=9, excerpt='空镜。', exclude=['分镜设计'])]
        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=rows,
                                       expected_basis_version=read()['basis_version'])).raise_for_status()
        body = dict(scope='identity_reading', basis_version=read()['basis_version'])
        assert client.post(CHAPTER + '/analysis/tasks', json=dict(
            **body, request_id=str(uuid4()), spans=[dict(start=6, end=9)])).status_code == 422
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(**body, request_id=str(uuid4())))
        task = execute(client, launch(), accepted)
        payload = json.loads(receipts[0]['request']['messages'][-1]['content'])
        assert len(receipts) == 2
        messages = receipts[1]['request']['messages']
        feedback = json.loads(messages[-1]['content'])
        assert feedback['matches'][0]['context'].strip() == '空镜。'
        assert '秘密' not in json.dumps(messages, ensure_ascii=False)
        assert payload['units'] == [dict(unit=1, text='空镜。')]
        assert task['status'] == 'succeeded', task
        reading = read()['understanding']['identity_reading']
        assert reading['complete'] and not reading['identities'] and reading['empty'][0]['start'] == 6


def test_incomplete_reanalysis_preserves_prior_judgments():
    assert not (BACKEND / '.env').exists()
    doctor = dict(name='医生', unit=1, excerpt='医生', attributes=dict(kind='person'), reason='先行')
    nurse = dict(doctor, name='护士', excerpt='护士', reason='跟随')
    valid = json.dumps(dict(identities=[doctor, nurse]))
    wrong = dict(unit=1, excerpt='不存在的原文', reason='无效出处')
    replies = [(valid, 'stop'), (valid, 'stop'), (valid, 'length'), (json.dumps(dict(identities=[])), 'stop'),
               (json.dumps(dict(identities=[doctor, dict(nurse, excerpt='别处')])), 'stop'),
               (json.dumps(dict(identities=[dict(doctor, evidence=[wrong]), nurse])), 'stop'),
               (json.dumps(dict(identities=[doctor, nurse], questions=[wrong])), 'stop'),
               (json.dumps(dict(identities=[doctor])), 'stop'), (None, 400)]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text='医生先行，护士跟随。', expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        followup = {}
        for index in range(len(replies)):
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'], **followup))
            task = execute(client, worker, accepted)
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            if index == 0:
                assert task['status'] == 'succeeded'
                original = read()['understanding']['identity_reading']
            elif index == 1:
                assert task['status'] == 'succeeded' and task['result']['applied']
                assert read()['understanding']['identity_reading'] == original
            else:
                assert task['status'] == 'failed' or not task['result']['identity_reading']['complete'], index
                assert read()['understanding']['identity_reading'] == original
        assert len(receipts) == len(replies)


@pytest.mark.parametrize('guesses_name', [True, False])
def test_isolated_pronoun_is_a_question_even_if_model_supplies_a_name(guesses_name):
    assert not (BACKEND / '.env').exists()
    guessed = dict(name='无名男子', unit=1, excerpt='他', attributes=dict(kind='person'), reason='只有代词')
    reply = (dict(identities=[guessed]) if guesses_name else
             dict(identities=[], questions=[dict(unit=1, excerpt='他', reason='不知其人')]))
    replies = [(json.dumps(reply), 'stop')]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text='他。', expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task
        assert len(receipts) == 1
        reading = read()['understanding']['identity_reading']
        assert not reading['identities'] and not reading['complete']
        question, = reading['questions']
        assert question['excerpt'] == '他' and question['start'] == 0 and question['reason']

def test_roles_keep_ids_and_reject_missing_or_invalid_sources():
    assert not (BACKEND / '.env').exists()
    young = dict(unit=1, excerpt='青年林渡', name='青年', scope='穿越前', reason='过去来客')
    old = dict(unit=2, excerpt='老年林渡', name='老年', scope='穿越后', reason='未来来客')
    lin = dict(name='林渡', unit=1, excerpt='青年林渡', attributes=dict(kind='person'), reason='跨时相见')
    replies = [(json.dumps(dict(identities=[dict(lin, roles=roles)])), 'stop')
               for roles in ([young, old], [young, old], [young], [young, dict(old, unit=1)], [young, young],
                             [dict(young, traits=["手杖"]), old])]
    with workload(iter(replies), worker_env={},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text='青年林渡穿越。\n老年林渡迎接过去的自己。', expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        followup = {}
        for index in range(len(replies)):
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'], **followup))
            task = execute(client, worker, accepted)
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            if index == 0:
                assert task['status'] == 'succeeded'
                original = read()['understanding']['identity_reading']
                roles = original['identities'][0]['roles']
                assert len({r['id'] for r in roles}) == 2
                assert all(r['source'] == 'automatic' for r in roles)
            elif index == 1:
                assert task['status'] == 'succeeded' and task['result']['applied']
                assert read()['understanding']['identity_reading'] == original
            else:
                assert task['status'] == 'failed' or not task['result']['identity_reading']['complete'], index
                assert read()['understanding']['identity_reading'] == original
        assert len(receipts) == len(replies)
