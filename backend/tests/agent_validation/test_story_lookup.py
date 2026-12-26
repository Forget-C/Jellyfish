"""T01、T14 对照工具回执、判断实收与重读。"""
import json

import pytest

from .controlled import analyze
from .handover import inputs
from .test_first_read import call as search, selected
from .test_owner_correction import call, feedback
from .test_story_f637 import check_f637, f637, submit
from .test_story_stop import stopped


def test_last_reread_is_reuse_even_when_undelivered():
    def reread(request):
        assert feedback(request, 'submit_events')['issues'][0]['position'] == [1, 0, 0]
        first = feedback(dict(messages=request['messages'][:-2]), 'first')
        return [search('again', reference=first['matches'][0]['reference'])]

    rounds = [([search('first', query='工程师', offset=40)], 'tool_calls'), (submit, 'tool_calls')]
    with analyze(inputs(True), {}, shared=True, merge_owner=True, verify_scope=True,
                 rounds=rounds,
                 final_reply=reread, delivery='tool_calls') as run:
        assert run.result['status'] == 'failed'
        budget = run.result['result']['budget']
        assert budget['search_results'] == ['完整', '完整']
        assert budget['search_ranges'] == [
            dict(matches=[[42, 45]], reused=[]),
            dict(matches=[], reused=[[42, 45]]),
        ]


def test_diagnosis_and_delivery():
    for cap in (3, 5):
        with f637(cap=cap) as run:
            assert run.payload['raw_text'] == inputs().raw_text
            issue, = feedback(run.requests[2], 'submit_events')['issues']
            assert issue['reasons'] == {'subject': '本事件缺少参与者'}
            assert issue['allowed'] == ['关系', '有依据的事件角色']
            assert issue['source'] == [8, 22]
            assert run.result['result']['budget']['search_results'] == ['完整', '完整']
            if cap == 3:
                stopped(run, '任务模型请求次数已达上限', 3)
                assert not any(feedback(r, 'owner') for r in run.requests)
                assert [item["request"] for item in run.result["result"]["budget"]["reading"]] == [2]
                continue
            check_f637(run)
            assert feedback(run.requests[4], 'edit_event')['complete']
            tool, = run.requests[3]['messages'][-2]['tool_calls']
            assert tool['function']['name'] == 'search_source'
            assert json.loads(tool['function']['arguments']) == dict(query='工程师')
            assert run.before['manual_decisions'] == run.after['manual_decisions']


def test_scattered_selection():
    body = dict(classifications=[
        dict(excerpt=text, category='待定事项', question='缺少已核实的章内身份')
        for text in ('师傅林渡，他命删稿', '师傅阿旧，他关门。')])
    calls = [search('find', query='他'), search('gap', query='姓名'),
             search('outside', query='他', offset=10), search('lost', reference='other'),
             search('failed', query='他', offset=99)]

    def decide(request):
        results = {m['tool_call_id']: json.loads(m['content']) for m in request['messages']
                   if m['role'] == 'tool'}
        if results['event_progress']['pending'] != ['尚未提交事件']:
            return '{}'
        if [(r['start'], r['end'], r['context']) for r in results['find']['matches']] != [
                (5, 6, '师傅林渡，他命删稿'), (19, 20, '师傅阿旧，他关门。')]:
            return '{}'
        return json.dumps(body, ensure_ascii=False)

    rounds = [(call('event_progress'), 'tool_calls'), (calls, 'tool_calls')]
    with analyze(selected(), body, shared=True, rounds=rounds, final_reply=decide) as run:
        assert '保密姓名' not in json.dumps(run.requests, ensure_ascii=False)
        assert run.after['raw_text'] == run.before['raw_text']
        assert run.result['result']['applied']
        expected = ['完整', '范围内无匹配', '无权访问', '引用无效', '查询失败']
        messages = run.requests[-1]['messages'][-5:]
        assert [json.loads(m['content'])['status'] for m in messages] == expected
        assert sorted(run.result['result']['budget']['search_results']) == sorted(expected)
        reading = run.result["result"]["budget"]["reading"]
        assert [item["status"] for item in reading] == expected
        assert reading[0]["positions"] == [[5, 6], [19, 20]]
        assert not any(item["new_text"] for item in reading)


@pytest.mark.parametrize('interrupt', [None, 'call-2'])
@pytest.mark.parametrize('limit,extra', [(48800, ()), (52000, ('师', '渡', '眼', '镜'))])
def test_compacted_reference_and_denied_offset(interrupt, limit, extra):
    basis = inputs(True)
    basis.authorized = [[0, 46]]
    basis.raw_text += '封存的窗台。'
    calls = [search(q, query=q) for q in ('工程师', '车间', '林渡', '眼镜', '阿旧', '误以为', '属于', *extra, '澄清')]

    def reread(request):
        last = feedback(request, '澄清')['matches'][0]
        return [search('read', reference=last['reference']), search('deny', query='窗', offset=47)]

    with analyze(basis, {}, shared=True, rounds=[(calls, 'tool_calls')],
                 limits={'task': {'input': limit}}, interrupt=interrupt, delivery='tool_calls', final_reply=reread) as run:
        assert '封存的窗台' not in json.dumps(run.requests, ensure_ascii=False)
        assert 'context' not in feedback(run.requests[1], '澄清')['matches'][0]
        budget = run.result['result']['budget']
        # 越权偏移在执行前即拒绝，只有原引用回读实际占用工具。
        assert budget['search_results'][-1] == '完整'
        for layer in ('task', 'operation'):
            assert budget[layer]['used']['tools'] == len(calls) + 1
        assert [r['reused'] for r in budget['search_ranges'] if r['reused']] == [[[36, 38]]]
        assert run.after == run.before


def test_remaining_is_not_already_supplied():
    basis = inputs()
    basis.raw_text = '雨' * 21 + '。'
    body = dict(classifications=[dict(excerpt=basis.raw_text, category='待定事项', question='天气待核实')])

    def more(request):
        page = feedback(dict(messages=request['messages'][:-1]), 'first')
        if page['status'] != '仍有剩余' or page['next_offset'] != 20:
            return []
        return [search('seen', query='雨。'), search('next', query='雨', offset=page['next_offset'])]

    def decide(request):
        page = feedback(request, 'next')
        if page['status'] != '完整' or [r['start'] for r in page['matches']] != [20]:
            return '{}'
        return json.dumps(body, ensure_ascii=False)

    rounds = [([search('first', query='雨'), search('previous', query='雨。')], 'tool_calls'),
              (more, 'tool_calls')]
    with analyze(basis, body, shared=True, rounds=rounds, final_reply=decide) as run:
        assert run.result['result']['applied']
        first, previous = [json.loads(m['content']) for m in run.requests[1]['messages'][-2:]]
        assert [r['start'] for r in first['matches']] == list(range(20))
        seen = json.loads(run.requests[2]['messages'][-2]['content'])
        assert seen['status'] == '已提供' and not seen['matches']
        assert seen['references'] == [previous['matches'][0]['reference']]
