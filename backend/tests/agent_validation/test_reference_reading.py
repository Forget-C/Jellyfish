"""同句代词与省略动作的独立指向。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


@pytest.mark.parametrize('automatic', [False, True])
def test_read_references(automatic):
    assert not (BACKEND / '.env').exists()
    names = ['林渡', '周宁']
    raw = '林渡看向周宁。\n他看着他，扶住桌子。'
    roster = [dict(name=name, excerpt=name, unit=1, reason='人物', attributes=dict(kind='person')) for name in names]
    manual = [dict(name=name, excerpt=name, id=str(i), source='manual', mentioned_only=False,
                   start=raw.index(name), end=raw.index(name)+2) for i, name in enumerate(names)]
    call = dict(type='function', id='read', function=dict(name='search_source', arguments=json.dumps(dict(query='周宁'))))
    replies = [(json.dumps(dict(identities=roster)), 'stop')] if automatic else []
    replies.append(([call], 'tool_calls'))
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=[] if automatic else manual,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        follow = {}

        def submit(scope):
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **follow))
            assert accepted.is_success, accepted.text
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded' and task['result']['applied'], task
            follow['followup'] = dict(intent='reanalyze_with_new_budget', task_id=task['task_id'])
            return task['result']

        identities = submit('identity_reading')['identity_reading']['identities'] if automatic else manual
        ids = [row['id'] for row in identities]
        refs = [dict(excerpt=quote, occurrence=num, targets=[ids[index]], role=role, reason='承接前句',
                     certainty='已确定', evidence=['林渡看向周宁'])
                for quote, num, role, index in [('他', 1, '主体', 0), ('他', 2, '客体', 1), ('扶住桌子', 1, '省略主语', 0)]]
        replies.append((json.dumps(dict(references=refs)), 'stop'))
        result = submit('references')
        payload = json.loads(receipts[-2]['request']['messages'][-1]['content'])
        assert [item['id'] for item in payload['identities']] == ids
        assert 'events' not in payload and 'raw_text' not in payload
        assert '周宁' in receipts[-1]['request']['messages'][-1]['content']
        saved = read()
        assert saved['raw_text'] == raw and not saved['source_explanations']
        assert not saved['understanding'].get('events')
        rows = saved['understanding']['references']
        assert rows == result['references']
        assert [(r['start'], r['targets'], r['certainty']) for r in rows] == [
            (8, [ids[0]], '已确定'), (11, [ids[1]], '已确定'), (13, [ids[0]], '已确定')]

        client.patch(CHAPTER, json=dict(source_classifications=[], expected_basis_version=saved['basis_version'])).raise_for_status()
        assert read()['understanding']['references'] == rows
        for order in ([1, 0, 0], [0, 1, 1]):
            from hashlib import sha256
            note = dict(id='context', source_version=sha256(raw.encode()).hexdigest(), policy_version=2,
                        text='{}看着{}，{}扶住桌子。'.format(*(names[i] for i in order)))
            client.patch(CHAPTER, json=dict(source_explanations=[note],
                         expected_basis_version=read()['basis_version'])).raise_for_status()
            changed = [dict(ref, targets=[ids[i]], explanation_ids=['context']) for ref, i in zip(refs, order)]
            replies.append((json.dumps(dict(references=changed)), 'stop'))
            result = submit('references')
            data = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert data['explanations'][0]['text'] == note['text']
            assert [row['targets'][0] for row in result['references']] == [ids[i] for i in order]
            assert read()['understanding']['references'] == result['references']
            assert len(read()['source_explanations']) == 1
