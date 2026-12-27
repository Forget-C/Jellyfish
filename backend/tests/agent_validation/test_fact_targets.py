"""AN-09 公开专项同稿核对可读上下文、可写目标及未决所指。"""
import json

from .test_fact_batches import facts_task


def test_fact_targets():
    raw = '阿旧出场。灯亮。他走了。'
    with facts_task(raw, defaults=True) as (read, analyze, event, _, replies, receipts):
        person, = read()['understanding']['identity_reading']['identities']
        actor = dict(start=0, excerpt='阿旧', role='主体', identity_id=person['id'])
        enter = dict(event('阿旧出场'), action='出场', participants=[actor])
        light = event('灯亮')
        wait = dict(start=8, excerpt='他走了', need='行动', anchor=dict(start=8, excerpt='他'))
        for target, answer in [
            (dict(mode='object', identity_id=person['id']), dict(events=[enter])),
            (dict(mode='selection', span=dict(start=5, end=8)), dict(events=[light])),
            (dict(mode='full'), dict(events=[enter, light], waits=[wait])),
        ]:
            count = len(receipts)
            selected = target['mode'] == 'selection'
            if selected:
                call = dict(type='function', id='look', function=dict(
                    name='search_source', arguments=json.dumps(dict(query='阿旧出场'))))
                replies.append(([call], 'tool_calls'))
            replies.append((json.dumps(answer), 'stop'))
            task = analyze('story_facts', fact_target=target)
            assert task['status'] == 'succeeded', task
            assert len(receipts) == count + 1 + selected
            if selected:
                tool = receipts[-1]['request']['messages'][-1]
                assert tool['role'] == 'tool' and '阿旧出场' in tool['content']
            payload = json.loads(receipts[count]['request']['messages'][-1]['content'])
            assert payload['raw_text'] == raw and payload['fact_target'] == target
            result = task['result']
            print(task['task_id'], target, result['goal'])
            assert result['adoption']['after'] == read()['basis_version']
            assert result['budget']['task']['limits']['requests'] == 8
            assert result['budget']['task']['used']['requests'] == 1 + selected
            assert result['budget']['task']['used']['tools'] == int(selected)
            assert [row['action'] for row in result['events']] == [row['action'] for row in answer['events']]
        current = read()['understanding']
        assert [row['action'] for row in current['events']] == ['出场', '灯亮']
        pending, = current['fact_waits']
        assert pending['anchor']['excerpt'] == '他' and pending['need'] == '行动'


def test_fact_target_prerequisites():
    import pytest
    from fastapi import HTTPException
    from app.core.contracts.source_analysis import FactTarget
    from app.services.chapters.tasks import require_fact_sources
    from .test_chapter_relations import chapter

    inputs = chapter()
    inputs.prior['project_checks'] = [dict(name='林渡')]
    target = FactTarget(mode='selection', span=dict(start=0, end=7))
    for project in (None, 'other'):
        with pytest.raises(HTTPException) as denied:
            require_fact_sources(inputs, target, 'project', project)
        assert denied.value.status_code == 403 and '故事资料' in denied.value.detail
    require_fact_sources(inputs, target, 'project', 'project')
    inputs.classifications.append(dict(inputs.classifications[0], exclude=['剧情事实']))
    with pytest.raises(HTTPException) as rejected:
        require_fact_sources(inputs, target, 'project', 'project')
    assert rejected.value.status_code == 422 and '选段' in rejected.value.detail


def test_fact_batch_rejects_unrelated_relation_and_feature():
    import pytest
    from app.core.contracts.source_analysis import FactTarget
    from app.services.chapters.story_analysis import FactBatches
    from app.services.directing.errors import DirectingOutputError
    from .test_chapter_relations import LINK, chapter

    inputs = chapter('林渡拥有铜表。灯亮。')
    light = dict(start=7, excerpt='灯亮', action='亮', nature='实际发生', layer='现实',
                 story_time='待定', audience='可见', participants=[])
    feature = dict(kind='外观', detail='铜表', purpose='剧情', duration='未知')
    assert FactBatches(inputs).submit(json.dumps(dict(relations=[LINK]))).relations
    inputs.fact_target = FactTarget(mode='selection', span=dict(start=7, end=10))
    for body in (dict(events=[light], relations=[LINK]), dict(events=[dict(light, features=[feature])])):
        with pytest.raises(DirectingOutputError):
            FactBatches(inputs).submit(json.dumps(body))
    assert FactBatches(inputs).submit(json.dumps(dict(events=[light]))).events


def test_revision_respects_new_scope_ceiling():
    raw = '阿旧出场。灯亮。'
    with facts_task(raw) as (_, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('灯亮')])), 'stop'))
        first = analyze('story_facts', fact_target=dict(mode='selection', span=dict(start=5, end=8)))
        assert first['status'] == 'succeeded'
        count = len(receipts)
        replies.append((json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')])), 'stop'))
        changed = analyze('classification', followup=dict(task_id=first['task_id'], intent='revise'))
        assert changed['status'] == 'succeeded', changed
        assert len(receipts) == count + 1
        budget = changed['result']['budget']
        assert budget['operation']['used']['requests'] == 2
        assert budget['task']['limits']['requests'] == 3


def test_unknown_fact_charge_bound_to_submission_target():
    with facts_task('阿旧出场。灯亮。门开。') as (_, analyze, event, _, replies, receipts):
        target = dict(mode='selection', span=dict(start=5, end=8))
        replies.append(('', 'unknown'))
        first = analyze('story_facts', fact_target=target)
        assert first['error_code'] == 'chapter_request_unknown'
        count = len(receipts)
        approval = dict(task_id=first['task_id'], intent='reanalyze_with_new_budget', accept_duplicate_charge=True)
        for other in [dict(mode='selection', span=dict(start=8, end=11)), dict(mode='full')]:
            analyze('story_facts', fact_target=other, followup=approval, denied=True)
        assert len(receipts) == count
        replies.append((json.dumps(dict(events=[event('灯亮')])), 'stop'))
        assert analyze('story_facts', fact_target=target, followup=approval)['status'] == 'succeeded'
        assert len(receipts) == count + 1


def test_revised_classification_cannot_send_fourth_request():
    from .test_first_read import call

    with facts_task('阿旧出场。灯亮。') as (_, analyze, event, _, replies, receipts):
        target = dict(mode='selection', span=dict(start=5, end=8))
        replies.append((json.dumps(dict(events=[event('灯亮')])), 'stop'))
        first = analyze('story_facts', fact_target=target)
        assert first['status'] == 'succeeded'
        count = len(receipts)
        for query in ('阿旧', '出场', '灯亮'):
            replies.append(([call(query, query=query)], 'tool_calls'))
        replies.append((json.dumps(dict(classifications=[dict(excerpt='阿旧出场。灯亮。', category='剧情正文')])), 'stop'))
        changed = analyze('classification', followup=dict(task_id=first['task_id'], intent='revise'))
        # 关联修订沿用第一笔事实请求，当前最多再实收两笔。
        assert changed['status'] == 'failed' and changed['error'] == '任务模型请求次数已达上限'
        assert len(receipts) == count + 2
        budget = changed['result']['budget']
        assert budget['operation']['used']['requests'] == budget['task']['used']['requests'] == 3
        assert budget['task']['remaining']['requests'] == 0
