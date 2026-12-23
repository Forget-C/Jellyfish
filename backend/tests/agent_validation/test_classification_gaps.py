"""错误的自动排版分类不能挡住本章的关键反证。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


def test_automatic_document_label_keeps_counterevidence_in_identity_input():
    assert not (BACKEND / '.env').exists()
    raw = '场记：黑衣人不是林渡。'
    wrong = dict(classifications=[dict(excerpt=raw, category='文档信息')])
    roster = dict(identities=[dict(unit=1, excerpt=word, name=word, attributes=dict(kind='person'),
                                   reason=raw) for word in ('黑衣人', '林渡')])
    replies = [(json.dumps(value, ensure_ascii=False), 'stop') for value in (wrong, roster)]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        followup = {}
        for scope in ('classification', 'identity_reading'):
            accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **followup))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded', task
            if scope == 'classification':
                followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
                chapter = read()
                assert chapter['source_classifications'][0]['category'] == '文档信息'
                assert not chapter['understanding'].get('identity_reading')
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert payload['units'] == [dict(unit=1, text=raw)]
        assert len(read()['understanding']['identity_reading']['identities']) == 2
