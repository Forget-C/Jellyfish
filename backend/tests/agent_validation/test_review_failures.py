"""T16、T18 从公开任务回执和章节重读核对失败隔离。"""
import json

from .controlled import CHAPTER
from .test_fact_batches import facts_task


def test_review_and_outline_failures():
    client = None

    def capture(api, _):
        nonlocal client
        client = api

    with facts_task('阿旧出场。灯亮。', prepare=capture) as (read, analyze, event, _, replies, receipts):
        facts = dict(events=[event('灯亮')], no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])
        outline = dict(summary='灯亮了。', events=[1], assessments=[dict(start=0, impact='无新增', reason='仅介绍人物')])

        def failures(scope, body):
            before = read()
            # 同一回复给出两种限定，不能静默取最后一种。
            field = 'layer' if scope == 'story_facts' else 'impact'
            ambiguous = json.dumps(body).replace(f'"{field}":', f'"{field}": "未知", "{field}":')
            missing = (dict(events=[dict(event('出场'), transfer=dict(giver=0))]) if scope == 'story_facts'
                       else dict(body, summary='无依据概述', events=[2]))
            for response, finish in [('', 'stop'), (ambiguous, 'stop'), (json.dumps(missing), 'stop'),
                                     (json.dumps(body), 'length'), (json.dumps(body), 'stop')]:
                cancel = response == json.dumps(body) and finish == 'stop'
                replies.append((response, finish))
                count = len(receipts)
                task = analyze(scope, cancel=cancel)
                assert task['status'] == ('cancelled' if cancel else 'failed'), task
                assert len(receipts) == count + 1
                request = json.dumps(receipts[-1]['request'], ensure_ascii=False)
                assert all(text not in request for text in ['无依据概述', '灯亮了。', '灯光亮起。'])
                assert read() == before

        for scope, body in [('story_facts', facts), ('outline', outline)]:
            failures(scope, body)
            replies.append((json.dumps(body), 'stop'))
            assert analyze(scope)['status'] == 'succeeded'
        chapter = read()
        original = chapter['understanding']['outline']
        assert original['summary'] == '灯亮了。'
        edit = dict(original=original, summary='灯光亮起。', items=[])
        client.patch(CHAPTER, json=dict(expected_basis_version=chapter['basis_version'],
                                        outline_edit=edit)).raise_for_status()
        assert read()['summary'] == '灯光亮起。'
        assert read()['understanding']['outline']['manual']
        failures('story_facts', facts)
        failures('outline', outline)


def test_only_missing_span_after_interruption():
    with facts_task('阿旧出场。灯亮。门开。') as (read, analyze, event, batch, replies, receipts):
        batch(event('灯亮'))
        replies.append(('{"events":[', 'length'))
        interrupted = analyze('story_facts')
        assert interrupted['status'] == 'succeeded'
        assert interrupted['result']['goal'] == dict(complete=False, adopted_events=[[5, 7]])
        light, = read()['understanding']['events']
        assert light['action'] == '灯亮'
        count = len(receipts)
        target = dict(mode='selection', span=dict(start=8, end=10))
        replies.append((json.dumps(dict(events=[event('门开')])), 'stop'))
        result = analyze('story_facts', fact_target=target)['result']
        assert len(receipts) == count + 1
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert payload['fact_target'] == target
        assert result['goal'] == dict(complete=True, adopted_events=[[8, 10]])
        after = read()['understanding']
        assert after['events'][0] == light and after['events'][1]['action'] == '门开'
        assert not after.get('outline')
