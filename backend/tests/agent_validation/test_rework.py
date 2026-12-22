"""F608-H 同一任务内的提前推断只存于回环提供方。"""
import json
from copy import deepcopy
from time import monotonic

from app.services.chapters.dependencies import review_dependencies
from .controlled import analyze
from .test_batches import call, feedback
from .test_dependencies import scene


def test_rework():
    waited, early = compare(False), compare(True)
    assert waited == early


def compare(early):
    basis, body = scene()
    clue = '拿取者是后者'
    basis.raw_text += clue + '。'
    item = body['classifications'][0]
    item['excerpt'] = basis.raw_text
    initial = review_dependencies(basis, body)
    assert initial.blockers == {1: ['他：多候选']}
    assert [e.action for e in initial.ready.values()] == ['下雨', '钟响']

    def resolve(name):
        answer = deepcopy(body)
        row = answer['classifications'][0]
        row['references'][0].update(targets=['b' if name == '阿旧' else 'a'], certainty='已确定',
                                    evidence=[clue if name == '阿旧' else '林渡'], reason='核对拿取者')
        event = row['events'][1]
        event['participants'][0]['name'] = name
        event['relations'][0]['subject'] = event['relations'][1]['target'] = name
        return answer

    marks = []
    drafts = []

    def search(_request):
        if early:
            drafts.append(review_dependencies(basis, resolve('林渡')).ready[1])
        marks.append(monotonic())
        return call('search_source', 'verify', query=clue)

    answer = resolve('阿旧')

    def finish(request):
        marks.append(monotonic())
        matches = feedback(request, 'verify').get('matches', [])
        if [m['excerpt'] for m in matches] != [clue]:
            return '{}'
        return json.dumps(resolve('阿旧'), ensure_ascii=False)

    with analyze(basis, answer, shared=True, rounds=[(search, 'tool_calls')], final_reply=finish) as run:
        result = run.result['result']
        events = run.after['understanding']['events']
        assert result['applied'] and result['events'] == events
        assert [e['action'] for e in events] == ['下雨', '拿走', '钟响']
        assert events[1]['participants'][0]['name'] == '阿旧'
        assert [(r['subject'], r['kind'], r['target']) for r in events[1]['relations']] == [
            ('阿旧', '持有', '物品'), ('物品', '所属', '阿旧')]
        assert len(drafts) == int(early)
        if early:
            assert drafts[0].participants[0].name == '林渡'
            assert [(r.subject, r.target) for r in drafts[0].relations] == [('林渡', '物品'), ('物品', '林渡')]
        budget = result['budget']
        assert budget['task']['used']['requests'] == 2 and budget['task']['used']['tools'] == 1
        print('提前', early, '查证往返秒', marks[1] - marks[0], '预算', budget)
        return events, budget['task']['limits']
