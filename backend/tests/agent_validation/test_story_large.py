"""T18 同一原文重放，按章节重读逐项核对独立事实。"""
import json
import pytest

from app.services.chapters.event_review import EventReview
from .controlled import analyze
from .handover import inputs, passage
from .location import TITLE, coverage_answer
from .test_story_retention import transfer


def sample():
    rows = transfer()['classifications']
    rows.extend(coverage_answer([TITLE], shared=True)["classifications"])
    for number in range(102):
        action = f'{number:03}号灯亮起'
        rows.append(passage(action + '。', action))
    basis = inputs(True)
    basis.raw_text = ''.join(row['excerpt'] for row in rows)
    return basis, rows


def encode(rows):
    return json.dumps(dict(classifications=rows), ensure_ascii=False)


ACTIONS = ['工程师在车间外', '林渡递眼镜给阿旧', '阿旧误认所有者', '林渡澄清眼镜属于工程师'] + [
    f'{number:03}号灯亮起' for number in range(102)]


def record(run, responses):
    used = run.result['result']['budget']['task']['used']
    assert used['requests'] == len(run.requests) == len(responses)
    print('受控响应（结束、字符、UTF-8 字节）',
          [(finish, len(text), len(text.encode())) for finish, text in responses],
          '任务计量', used, '提供方 Token 与费用未知')
    assert run.before['manual_decisions'] == run.after['manual_decisions']


@pytest.mark.parametrize('case', ['complete', 'duplicate', 'invalid'])
def test_whole(case):
    basis, rows = sample()
    if case == 'duplicate':
        rows.append(rows[-1])
    content = encode(rows)
    if case == 'invalid':
        content = content[:-1]
    report = EventReview.from_response(basis, content, 'stop', window=(0, 870))
    if case == 'invalid':
        assert report.blocked == '无法解析' and not report.structure_checked
    elif case == 'duplicate':
        assert report.location_checked and 'duplicate [862,870)' in report.blocked
    else:
        assert report.complete
    with analyze(basis, {}, merge_owner=True, shared=True, variant='E', candidate_requests=3,
                 raw_response=content) as run:
        assert run.content == content and run.finish == 'stop'
        record(run, [(run.finish, run.content)])
        if case != 'complete':
            assert run.result['status'] == 'failed' and run.after == run.before
            return
        assert run.result['result']['goal']['complete']
        reading = run.after['understanding']
        assert [e['action'] for e in reading['events']] == ACTIONS
        assert [(f['kind'], f['start'], f['end']) for f in reading['features']] == [
            ('拍法', 49, 51), ('时长', 52, 54)]


@pytest.mark.parametrize('prior', [False, True])
@pytest.mark.parametrize('case', ['missing', 'duplicate', 'length'])
def test_split(case, prior):
    basis, rows = sample()
    initial = dict(classifications=sample()[1]) if prior else None
    fragment = encode(rows)[:-1]
    report = EventReview.from_response(basis, fragment, 'length')
    assert report.blocked == '截断' and not report.structure_checked
    first, second = rows[:53], rows[53:]
    if case == 'missing':
        first[1]['events'][0]['relations'][2]['subject'] = 'missing'
        review = EventReview.from_response(basis, encode(first), 'stop', window=(0, 438))
        assert sorted(issue.position for issue in review.issues) == [(1, 0, 1), (1, 0, 2)]
    elif case == 'duplicate':
        second.append(second[-1])
    finish = 'length' if case == 'length' else 'stop'
    with analyze(basis, dict(classifications=second), merge_owner=True, shared=True, variant='E',
                 candidate_requests=3, prior_answer=initial, delivery=finish,
                 rounds=[(fragment, 'length'), (lambda _: encode(first), 'stop')]) as run:
        for request, span in zip(run.requests[1:], ('[0,438)', '[438,870)'), strict=True):
            assert f'只提交 {span}' in request['messages'][0]['content']
            assert fragment not in str(request) and not request.get('tools')
        record(run, [('length', fragment), ('stop', encode(first)), (run.finish, run.content)])
        result = run.result['result']
        if case == 'missing':
            assert result['applied'] and not result['goal']['complete']
            assert sorted(result['pending_relations']) == [[1, 0, 1], [1, 0, 2]]
            events = run.after['understanding']['events']
            assert [e['action'] for e in events] == ACTIONS
            if prior:
                assert result['deferred_ranges'] == [[8, 22]]
                assert events == run.before['understanding']['events']
            else:
                assert events == result['events']
                assert [r['kind'] for r in events[1]['relations']] == ['owns']
            return
        reason = 'duplicate [862,870)' if case == 'duplicate' else '截断'
        assert reason in run.result['error'] and run.result['status'] == 'failed'
        budget = result['budget']
        assert budget['verified_ranges'] == [[0, 438]]
        assert budget['unprocessed'] == [[438, 870]]
        assert [e['action'] for e in budget['verified']['events']] == ACTIONS[:52]
        assert run.after == run.before
