"""下游查证只留具体疑问，不能借用身份阶段剩余轮次。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


@pytest.mark.parametrize('kind', ['漏人', '错合', '漏合', '新反证'])
def test_downstream_questions(kind):
    assert not (BACKEND / '.env').exists()
    raw = '林先生扶住另一位林先生。\n扶人者被孩子叫作老师。'
    person = dict(unit=1, name='林先生', excerpt='林先生扶住', reason='扶人者', attributes=dict(kind='person'),
                  roles=[dict(unit=1, name='救助者', excerpt='林先生扶住', reason='扶住他人', scope='当场')],
                  aliases=[dict(unit=1, excerpt='林先生', occurrence=1)])
    call = dict(type='function', id='read', function=dict(name='search_source',
                arguments=json.dumps(dict(query='另一位'))))
    replies = [(json.dumps(dict(identities=[person])), 'stop'), ([call], 'tool_calls')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()

        def submit(scope, **kwargs):
            accepted = client.post(CHAPTER+'/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **kwargs))
            assert accepted.is_success, accepted.text
            return execute(client, worker, accepted)

        initial = submit('identity_reading')
        upstream = read()['understanding']['identity_reading']
        assert upstream['rounds_used'] == 0 and len(upstream['identities']) == 1
        target = upstream['identities'][0]['id']
        candidate = dict(target=target, evidence=dict(unit=1, excerpt='林先生扶住'), reason='同姓', uncertainty='两人同场')
        clue = dict(unit=1, excerpt='另一位林先生', kind='称谓', candidates=[candidate],
                    question=dict(kind=kind, counterevidence=[dict(unit=1, excerpt='扶住另一位')],
                                  impact='被扶者未定', suggestion='请重判身份'))
        ref = dict(excerpt='林先生', occurrence=2, targets=[target], role='客体', reason='同名',
                   certainty='已确定', evidence=['林先生扶住'])
        teacher = dict(ref, excerpt='老师', occurrence=1, role='称呼', reason='仅此处孩子对扶人者的称呼',
                       evidence=['扶人者被孩子叫作老师'])
        replies.append((json.dumps(dict(mentions=[clue], references=[ref, teacher])), 'stop'))
        task = submit('references', followup=dict(intent='reanalyze_with_new_budget', task_id=initial['task_id']))
        assert task['status'] == 'succeeded' and task['result']['applied'], task.get('error')
        assert len(receipts) == 3
        assert [t['function']['name'] for t in receipts[1]['request']['tools']] == ['search_source', 'submit_references']
        assert '扶住另一位' in receipts[-1]['request']['messages'][-1]['content']
        assert task['result']['budget']['task']['used']['corrections'] == 0
        progress = task['result']['reference_progress']
        assert progress['issues'][0]['issue'] == 'identity_question' and not progress['revisable']
        saved = read()['understanding']
        assert saved['identity_reading'] == upstream
        assert saved['source_mentions'] == task['result']['source_mentions']
        row, = saved['source_mentions']
        assert row['start'] == raw.index('另一位') and row['candidates'][0]['target'] == target
        assert row['question'] == dict(clue['question'], counterevidence=[dict(start=3, end=8, excerpt='扶住另一位')])
        only, = saved['references']
        assert only['targets'] == [target] and only['reason'] == teacher['reason'] and only['excerpt'] == '老师'

        if kind == '漏人':
            # 下游直接要求上游重判时，拒绝越权输出，不另行开新请求。
            replies.append((json.dumps(dict(identities=[person], recheck=[clue])), 'stop'))
            illegal = submit('references', followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
            assert illegal['status'] == 'failed' and len(receipts) == 4
            assert read()['understanding'] == saved


def test_invalid_counterevidence_is_not_used():
    from app.core.contracts.source_analysis import ReferenceReading
    from app.services.chapters.source_mentions import locate_mentions

    raw = '另一位林先生。\n不在阅读范围。'
    mention = dict(unit=1, excerpt='另一位林先生', kind='描述',
                   question=dict(kind='漏人', counterevidence=[dict(unit=2, excerpt='不在阅读范围')],
                                 impact='无法确认', suggestion='补充身份'))
    reading = ReferenceReading.model_validate(dict(mentions=[mention]))
    rows, issues = locate_mentions(raw, [(0, raw.index('\n'))], reading.mentions, set())
    assert rows[0]['needs_review'] and not rows[0]['question']['counterevidence']
    assert issues[0]['issue'] == 'not_readable'
