"""从公开任务核对同名称谓的原句和条件。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


def test_alias_candidates():
    assert not (BACKEND / '.env').exists()
    raw = '林先生扶住另一位林先生。\n同事叫前者林工。\n他看着刚才说话的人。'
    conditions = dict(speaker='小张', relationship='同事', time='白天', place='厂里', stage='退休前')
    title = dict(unit=1, excerpt='林先生', occurrence=1)
    engineer = dict(unit=2, excerpt='林工', conditions=conditions)
    first = dict(name='林渡', unit=1, excerpt='林先生扶住', attributes=dict(kind='person'),
                 reason='扶人者', aliases=[title, engineer])
    second = dict(first, excerpt='另一位林先生', reason='被扶者', aliases=[dict(title, occurrence=2)])
    replies = [(json.dumps(dict(identities=[first, second])), 'stop')]
    for invalid in [dict(title, occurrence=3), dict(unit=1, excerpt='林先生'),
                    dict(unit=3, excerpt='他'), dict(engineer, conditions=dict(time=' ')),
                    dict(engineer, conditions=dict(asset='同一张照片'))]:
        replies.append((json.dumps(dict(identities=[dict(first, aliases=[invalid]), second])), 'stop'))
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        worker = launch()
        task = execute(client, worker, accepted)
        assert task['status'] == 'succeeded' and task['result']['applied']
        assert len(receipts) == 1
        saved = read()['understanding']['identity_reading']
        assert saved == task['result']['identity_reading']
        a, b = saved['identities']
        assert a['id'] != b['id']
        assert [(r['excerpt'], r['start']) for r in a['aliases']] == [('林先生', 0), ('林工', 18)]
        assert a['aliases'][1]['conditions'] == conditions
        assert [(r['excerpt'], r['start']) for r in b['aliases']] == [('林先生', 8)]
        assert not read()['understanding'].get('references')
        for _ in replies[1:]:
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version'],
                followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])))
            task = execute(client, worker, accepted)
            assert task['status'] == 'failed'
            assert read()['understanding']['identity_reading'] == saved
        assert len(receipts) == len(replies)
