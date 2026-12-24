"""T16、T18 从公开任务回执和章节重读核对失败隔离。"""
import json

from .test_fact_batches import facts_task


def test_review_and_outline_failures():
    with facts_task('阿旧出场。灯亮。') as (read, analyze, event, _, replies, receipts):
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
                assert '无依据概述' not in request and '灯亮了。' not in request
                assert read() == before

        for scope, body in [('story_facts', facts), ('outline', outline)]:
            failures(scope, body)
            replies.append((json.dumps(body), 'stop'))
            assert analyze(scope)['status'] == 'succeeded'
        assert read()['understanding']['outline']['summary'] == '灯亮了。'
        failures('story_facts', facts)
        failures('outline', outline)
