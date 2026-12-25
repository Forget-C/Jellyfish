"""T17、T18、T28。三批事实中间漏交敲门，按实收回执继续。"""
import json

from .test_fact_batches import facts_task
from .test_mysql_budget import from_source
from .test_owner_correction import call, feedback


def test_middle_gap():
    lights = [f'{i:03}号灯亮起' for i in range(100)]
    actions = lights[:50] + ['敲门'] + lights[50:]
    raw = '阿旧在场。' + ''.join(word + '。' if word != '敲门' else '他敲门。' for word in actions)
    with facts_task(raw, interrupt='return-2') as (read, analyze, event, _, replies, receipts):
        rows = list(map(event, actions))
        for receipt in receipts:
            from_source(raw, None)(receipt['request'])

        def submit(key, events):
            calls = call('submit_facts', body=json.dumps(dict(events=events)))
            calls[0]['id'] = key
            return calls

        def middle(request):
            assert feedback(request, 'left')['candidates']['events'] == 50
            return submit('middle', [dict(rows[50], unknown='X17')])

        def right(request):
            issue = feedback(request, 'middle')
            assert issue == {'issue': '请核对剧情事实的分类、出处和逐处所指'}
            return json.dumps(dict(events=rows[51:], no_additions=[
                dict(start=0, excerpt='阿旧在场。', reason='无新增')]))

        replies.extend([(from_source(raw, submit('left', rows[:50])), 'tool_calls'),
                        (middle, 'tool_calls'), (right, 'stop')])
        task = analyze('story_facts')
        assert task['status'] == 'succeeded' and len(receipts) == 5
        result = task['result']
        assert not result['goal']['complete']
        partial = read()
        independent = partial['understanding']['events']
        assert [e['action'] for e in independent] == lights
        assert result['stages'][0]['questions'] == [dict(start=405, excerpt='他敲门。', need='核实有无新增')]
        target = dict(mode='selection', span=dict(start=405, end=409))

        def fix(request):
            data = json.loads(request['messages'][-1]['content'])
            assert data['raw_text'] == raw
            assert data['fact_target'] == target
            return submit('repeat', [rows[50], rows[50]])

        def confirm(request):
            receipt = feedback(request, 'repeat')
            assert receipt['candidates']['events'] == 1
            return submit('unique', [rows[50]])

        def finish(request):
            assert feedback(request, 'unique')['candidates']['events'] == 1
            return '{}'

        replies.extend([(fix, 'tool_calls'), (confirm, 'tool_calls'), (finish, 'stop')])
        retry = analyze('story_facts', fact_target=target)
        assert retry['status'] == 'succeeded' and len(receipts) == 8
        assert retry['result']['goal'] == dict(complete=True, adopted_events=[[406, 408]])
        chapter = read()
        assert chapter['source_explanations'] == partial['source_explanations']
        saved = chapter['understanding']['events']
        assert [e for e in saved if e['action'] != '敲门'] == independent
        assert [e['action'] for e in sorted(saved, key=lambda e: e['start'])] == actions
