"""F682 受控规则。只向回环提供方开放目标原稿。"""
import json

import pytest

from .controlled import analyze
from .handover import inputs
from .test_declared_rules import RULE, SOURCE


def test_worker_returns_exact_local_exceptions():
    text = SOURCE + '\nA03~乙~少列'
    basis = inputs()
    basis.raw_text = text + '\n禁止外发'
    basis.authorized = [[0, len(text)]]
    rule = dict(RULE, start=0, end=len(text))
    def request(key, **changes):
        return [dict(type='function', id=key, function=dict(name='split_script_table',
                     arguments=json.dumps(dict(rule=rule | changes))))]

    calls = request('extra', command='delete') + request('scope', end=len(basis.raw_text)) + request('parse')
    rounds = [(calls, 'tool_calls')]
    answer = dict(classifications=[dict(excerpt=line.strip(), category='剧本结构')
                                   for line in text.splitlines()])
    with analyze(basis, answer, shared=True, extra_tools=('split_script_table',), rounds=rounds,
                 final_reply=lambda _: json.dumps(answer, ensure_ascii=False)) as run:
        assert '禁止外发' not in json.dumps(run.requests, ensure_ascii=False)
        assert run.result['status'] == 'succeeded'
        replies = {r['tool_call_id']: json.loads(r['content']) for r in run.requests[-1]['messages']
                   if r['role'] == 'tool'}
        assert replies['extra']['locations'] == [['rule', 'command']]
        assert replies['scope']['issue'] == 'outside_scope'
        feedback = replies['parse']
        assert 'rows' in feedback, feedback
        rows = feedback['rows']
        assert rows[-1]['issue'] == 'column_mismatch'
        assert rows[-1]['span'] == [text.index('A03'), len(text)]
        assert rows[2]['fields']['duration']['quote'] == '4.5秒'
        assert rows[3]['fields']['requirement']['quote'] == '远景'
        assert run.after['raw_text'] == basis.raw_text


@pytest.mark.parametrize('repair', [False, True])
def test_worker_reuses_or_repairs_verified_sample_in_same_chapter(repair):
    text = SOURCE + '\n◆门口\n番~原话~发声~长度\nB01~回头~乙~2秒\n未归属文字'
    if repair:
        text = SOURCE + text[len(SOURCE):].replace('~', ';')
    basis = inputs()
    basis.raw_text = text
    basis.authorized = [[0, len(text)]]

    def request(key, rule, **options):
        return ([dict(type='function', id=key, function=dict(name='split_script_table',
                      arguments=json.dumps(dict(rule=rule, **options))))], 'tool_calls')

    later = dict(start=len(SOURCE)+1, end=len(text))
    if repair:
        rounds = [request('sample', dict(RULE, start=0, end=len(text))),
                  request('later', dict(RULE, **later, separator=';'), repair=0)]
    else:
        rounds = [request('sample', dict(RULE, start=0, end=len(SOURCE))),
                  request('later', dict(reuse=0, **later))]
    answer = dict(classifications=[dict(excerpt=line.strip(), category='剧本结构')
                                   for line in text.splitlines()])
    with analyze(basis, answer, shared=True, extra_tools=('split_script_table',), rounds=rounds,
                 final_reply=lambda _: json.dumps(answer, ensure_ascii=False)) as run:
        assert run.result['status'] == 'succeeded'
        replies = {r['tool_call_id']: json.loads(r['content']) for r in run.requests[-1]['messages']
                   if r['role'] == 'tool'}
        rows = replies['later']['rows']
        if repair:
            assert all(row['issue'] for row in replies['sample']['rows'][6:])
            assert rows[:6] == replies['sample']['rows'][:6]
            rows = rows[6:]
        assert rows[2]['fields']['speaker']['quote'] == '乙'
        assert rows[2]['fields']['dialogue']['quote'] == '回头'
        assert rows[-1]['span'] == [text.index('未归属'), len(text)]
        assert rows[-1]['issue']
        assert run.after['raw_text'] == text
