"""相同蒙面人的匿名、未知、留白、暂不揭示与未完成。"""
import json
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.core.contracts.source_analysis import ReferenceReading
from app.services.chapters.reference_use import reference_use
from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute

RAW = '蒙面人进门，他一直守在门边。林渡在屋内。来者没看清。另一个人是谁故意不说明。黑衣人是林渡，此时不能露脸。'
UNKNOWN = dict(excerpt='来者', targets=[], role='主体', certainty='未知', reason='没看清', evidence=['来者没看清'])
BLANK = dict(UNKNOWN, excerpt='另一个人', origin='原文明示', certainty='有意留白',
             reason='故意不说明', evidence=['另一个人是谁故意不说明'])
SECRET = dict(UNKNOWN, excerpt='黑衣人', targets=['b'], certainty='已确定', concealed=True,
              reason='身份明确', evidence=['黑衣人是林渡', '此时不能露脸'])


@pytest.mark.parametrize('ref', [
    dict(UNKNOWN, certainty='有意留白'), dict(BLANK, evidence=[]),
    dict(SECRET, evidence=['黑衣人是林渡']), dict(SECRET, evidence=['黑衣人是林渡'] * 2),
])
def test_need_explicit_support(ref):
    with pytest.raises(ValidationError):
        ReferenceReading.model_validate(dict(references=[ref]))


@pytest.mark.parametrize('case', ['valid', 'missing', 'length', 'parse', 'budget', 'error', 'foreign'])
def test_disclosure(case):
    assert not (BACKEND / '.env').exists()
    people = [dict(id=key, name=name, excerpt=name, source='manual', mentioned_only=False,
                   start=RAW.index(name), end=RAW.index(name)+len(name))
              for key, name in [('a', '蒙面人'), ('b', '林渡')]]
    refs = [dict(UNKNOWN, excerpt='他', certainty='已确定', targets=['a'], reason='连续动作', evidence=['蒙面人进门']),
            dict(UNKNOWN, candidates=['other'] if case == 'foreign' else ['a', 'b']), BLANK, SECRET]
    reply = json.dumps(dict(references=refs))
    content = {'missing': '{}', 'parse': 'invalid'}.get(case, reply)
    options = {'JELLYFISH_SOURCE_AGENT': '1'}
    if case == 'budget':
        options['JELLYFISH_SOURCE_LIMITS'] = '{"task":{"input":1}}'
    with workload(iter([(content, case if case in ('length', 'error') else 'stop')]),
                  worker_env=options, provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=RAW, source_identities=people,
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        before = read()
        task = execute(client, launch(), client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='references', basis_version=before['basis_version'])))
        saved = read()
        assert saved['source_identities'] == before['source_identities']
        assert len(receipts) == int(case != 'budget')
        if case == 'foreign':
            assert task['status'] == 'succeeded' and task['result']['applied']
            assert [row['excerpt'] for row in saved['understanding']['references']] == ['他', '另一个人', '黑衣人']
            issue, = task['result']['reference_progress']['issues']
            assert issue['excerpt'] == '来者' and issue['issue'] == 'unknown_identity'
            return
        if case != 'valid':
            assert task['status'] == 'failed' and task['error'], task
            assert saved['understanding'] == before['understanding']
            return
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        assert '没看清' in receipts[0]['request']['messages'][-1]['content']
        rows = saved['understanding']['references']
        assert rows == task['result']['references']
        assert [row['start'] for row in rows] == [RAW.index(ref['excerpt']) for ref in refs]
        anonymous, unknown, blank, secret = rows
        def use(ref, need):
            return reference_use(saved, {key: ref[key] for key in ('start', 'end', 'excerpt')}, need)

        assert use(anonymous, '唯一主体').targets == ('a',)
        assert use(unknown, '保留留白').status == '依赖未决'
        assert use(blank, '保留留白').status == '可用'
        assert use(secret, '身份').evidence[-1]['purpose'] == '暂不揭示'
        assert anonymous['targets'] == ['a']
        assert unknown['candidates'] == ['a', 'b'] and not unknown['targets'] and unknown['reason'] == '没看清'
        assert blank['certainty'] == '有意留白' and blank['evidence'][0]['excerpt'] == BLANK['evidence'][0]
        assert secret['targets'] == ['b'] and secret['concealed']
        assert [RAW[e['start']:e['end']] for e in secret['evidence']] == SECRET['evidence']
        assert secret['evidence'][-1]['purpose'] == '暂不揭示'
        assert not saved['understanding'].get('events')

        # 同一处没看清可由作者另行明确留白，不能把模型的未知当作这一决定。
        decision = dict(start=unknown['start'], end=unknown['end'], excerpt='来者', targets=[],
                        certainty='有意留白', reason='作者刻意不说明来者身份')
        people[0]['references'] = [decision]
        client.patch(CHAPTER, json=dict(source_identities=people,
                     expected_basis_version=saved['basis_version'])).raise_for_status()
        assert read()['source_identities'][0]['references'] == [decision]
        assert len(receipts) == 1
