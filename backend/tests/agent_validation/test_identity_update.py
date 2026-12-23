"""整章授权后核对旧判断。只控制外部提供方。"""
import json
from hashlib import sha256
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


def test_authorized_identity_update():
    assert not (BACKEND / '.env').exists()
    first = '黑衣人开门。林渡坐着。'
    old = '黑衣人是林渡'
    new = '黑衣人是林渡的哥哥'
    person = dict(name='林渡', unit=1, excerpt='林渡', attributes=dict(kind='person'), reason='坐着')
    shadow = dict(person, name='黑衣人', excerpt='黑衣人', reason='开门')
    brother = dict(shadow, name='哥哥', evidence=[dict(unit=2, excerpt=new, reason='结尾揭明')])
    withdrawal = dict(previous=2, unit=2, excerpt=new, reason='黑衣人已明确是哥哥，不另立一人')
    replies = [dict(identities=[person, shadow]), dict(identities=[person, brother]),
               dict(identities=[person, brother], withdrawn=[dict(withdrawal, excerpt='错误')]),
               dict(identities=[person, brother], withdrawn=[withdrawal]),
               dict(identities=[person, brother]), dict(identities=[person, brother]),
               dict(identities=[person, brother]),
               dict(classifications=[dict(category='剧情正文', excerpt=first)])]
    with workload(iter((json.dumps(reply), 'stop') for reply in replies),
                  worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def patch(**values):
            client.patch(CHAPTER, json=dict(**values, expected_basis_version=read()['basis_version'])).raise_for_status()

        fixed = dict(id='fixed', category='剧情正文', start=0, end=5, excerpt='黑衣人开门')
        patch(raw_text=first + '\n' + old, source_classifications=[fixed])
        classifications = read()['source_classifications']
        worker = launch()
        followup = {}
        for index in range(len(replies)):
            raw = first + '\n' + new
            if index == 1:
                patch(raw_text=raw)
            if index == 4:
                patch(source_explanations=[dict(id='note', source_version=sha256(raw.encode()).hexdigest(),
                                                policy_version=2, text='哥哥名叫林远')])
                assert not read()['understanding']['identity_reading']['complete']
            if index == 6:
                patch(source_identities=[dict(id='lin', name='林渡', excerpt='林渡', start=6, end=8,
                                              mentioned_only=False, source='manual')])
                assert not read()['understanding']['identity_reading']['complete']
            assert read()['source_classifications'] == classifications
            scope = (dict(scope='identity_reading') if index < 7 else
                     dict(scope='selection', spans=[dict(start=0, end=len(first))]))
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), **scope, basis_version=read()['basis_version'], **followup))
            task = execute(client, worker, accepted)
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            payload = json.loads(receipts[index]['request']['messages'][-1]['content'])
            if index == 7:
                assert payload['raw_text'] == first and new not in str(receipts[index]['request'])
                assert task['status'] == 'succeeded' and task['result']['applied'], task
                updated = read()
                assert updated['understanding']['identity_reading'] == saved
                assert updated['source_classifications'][0]['excerpt'] == '黑衣人开门'
                continue
            if index == 6:
                assert payload['identities'][0]['id'] == 'lin'
            assert [r['text'] for r in payload['units']] == [first, old if index == 0 else new]
            saved = read()['understanding']['identity_reading']
            if index == 0:
                initial = saved['identities']
            else:
                assert payload['previous'][0]['name'] == '林渡'
                assert saved['identities'][0]['id'] == initial[0]['id']
            if index in (1, 2):
                assert task['status'] == 'failed' and saved['identities'] == initial
            else:
                assert task['status'] == 'succeeded' and task['result']['applied'], task
            if index == 3:
                assert saved['withdrawn'][0]['id'] == initial[1]['id']
                assert saved['identities'][1]['name'] == '哥哥'
                patch(title='新章名不参与本轮判断')
                assert read()['understanding']['identity_reading'] == saved
                preview = client.post(CHAPTER + '/identity-preview', json=dict(raw_text=new + '\n' + first + '\n'))
                changed = preview.raise_for_status().json()['data']['understanding']['identity_reading']
                assert changed['identities'][1]['needs_review']
                assert not changed['identities'][0].get('needs_review')
            if index >= 4:
                assert payload['explanations'][0]['text'] == '哥哥名叫林远'
        assert len(receipts) == len(replies)


def test_ambiguous_quote_is_retained_for_review_only():
    assert not (BACKEND / '.env').exists()
    line = '林渡走来。'
    person = dict(name='林渡', unit=1, excerpt='林渡', attributes=dict(kind='person'), reason='走来')
    answers = [dict(identities=[person]), dict(identities=[], questions=[
        dict(unit=1, excerpt='林渡', reason='同一句出现两次，待核对')])]
    with workload(iter((json.dumps(reply), 'stop') for reply in answers),
                  worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        worker = launch()
        followup = {}
        for raw in (line, '甲' + line + '\n乙' + line):
            client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'], **followup))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded', task
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            reading = read()['understanding']['identity_reading']
            if raw == line:
                previous = reading['identities'][0]
                for revised in ['灯亮。' + line, '“林渡”走来。', '林渡。走来。', '林渡\n走来。', '林渡并未走来。']:
                    preview = client.post(CHAPTER + '/identity-preview', json=dict(raw_text=revised))
                    state = preview.raise_for_status().json()['data']['understanding']['identity_reading']
                    item, = state['identities']
                    assert item['id'] == previous['id'] and not state['complete']
                    if revised.startswith('灯亮'):
                        assert item['start'] == 3 and not item.get('needs_review')
                    else:
                        assert item['needs_review']
                assert read()['understanding']['identity_reading'] == reading
            else:
                assert 'previous' not in json.loads(receipts[-1]['request']['messages'][-1]['content'])
                assert not reading['complete'] and reading['questions']
                assert reading['identities'] == [dict(previous, needs_review=True)]


def test_confirmed_fields_block_only_matching_revisions():
    assert not (BACKEND / '.env').exists()
    raw = '林渡进门。阿青喊林先生。陌生人签字。'
    person = dict(name='林渡', unit=1, excerpt='林渡', attributes=dict(kind='person'), reason='进门者',
                  aliases=[dict(unit=1, excerpt='林先生', conditions=dict(speaker='阿青'))])
    other = dict(person, name='陌生人', excerpt='陌生人', reason='签字者', aliases=[])
    updated = dict(person, reason='结尾揭示', attributes=dict(kind='group'),
                   aliases=[dict(unit=1, excerpt='林先生', conditions=dict(speaker='陌生人'))])
    replies = [dict(identities=[person]), dict(identities=[updated, other])]
    with workload(iter((json.dumps(reply), 'stop') for reply in replies),
                  worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        def patch(**values):
            client.patch(CHAPTER, json=dict(**values, expected_basis_version=read()['basis_version'])).raise_for_status()

        def preview(**changes):
            result = client.post(CHAPTER + '/identity-preview', json=dict(role_changes=changes))
            return result.raise_for_status().json()['data']

        patch(raw_text=raw)
        worker = launch()
        followup = {}
        for i in range(2):
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'], **followup))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded' and task['result']['applied'], task
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            if i == 0:
                option, = preview(edits={}, selections=[])['evidence']
                changes = dict(edits={}, selections=[r['key'] for r in option['fields'] if r['kind'] != 'basis'])
                patch(role_changes=dict(changes, confirmation=preview(**changes)['confirmation']))
        saved = read()['understanding']
        first, second = saved['identity_reading']['identities']
        assert first['attributes']['kind'] == 'person' and first['aliases'][0]['conditions']['speaker'] == '阿青'
        assert first['reason'] == '结尾揭示' and second['name'] == '陌生人'
        assert len(saved['identity_reading']['field_conflicts']) == 2
        assert not saved['identity_reading']['complete']
        current, added = preview(edits={}, selections=[])['evidence']
        assert not added['confirmed']
        assert {r['kind'] for r in current['fields'] if r.get('conflict')} == {'type', 'alias'}
        assert {row['kind'] for row in saved['confirmations']} == {'name', 'type', 'alias'}
        assert len(receipts) == 2
        assert json.loads(receipts[1]['request']['messages'][-1]['content'])['previous'][0]['confirmed']
