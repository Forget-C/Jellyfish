"""对白视角按具体出处核对，隔离外层与引语内的说话人。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


def test_outer_speaker_alone_cannot_establish_quoted_viewpoint():
    assert not (BACKEND / '.env').exists()
    outer = '林渡对周宁说'
    raw = outer + '：“我留下。纸条上写着‘我等你’。”'
    people = [dict(id=key, name=name, excerpt=name, start=raw.index(name), end=raw.index(name) + 2,
                   source='manual', mentioned_only=False) for key, name in [('lin', '林渡'), ('zhou', '周宁')]]
    first = dict(excerpt='我', occurrence=1, targets=['lin'], role='说话人', reason='外层直接对白',
                 certainty='已确定', evidence=[dict(excerpt=outer, occurrence=1, condition='外层直接对白')])
    refs = [first, dict(first, occurrence=2, evidence=[outer]),
            dict(first, excerpt='你', occurrence=1, role='听者', targets=[], certainty='未知',
                 reason='纸条未署收件人', evidence=['纸条上写着'])]
    replies = [(json.dumps(dict(references=refs)), 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_identities=people,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        task = execute(client, launch(), client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=read()['basis_version'])))
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        saved = read()
        rows = saved['understanding']['references']
        assert rows == task['result']['references']
        assert [r['certainty'] for r in rows] == ['已确定', '有倾向', '未知']
        assert rows[2]['targets'] == [] and rows[0]['evidence'][0]['condition'] == '外层直接对白'
        assert saved['raw_text'] == raw and not saved['understanding'].get('events')
        messages = receipts[0]['request']['messages']
        assert raw in json.loads(messages[-1]['content'])['units'][0]['text']
        assert '嵌套对白' in str(messages)
