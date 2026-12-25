"""T17 在 03 原稿上分开核对结构拒绝、定位拒绝及关系暂缓。"""
import json

import pytest

from app.services.chapters.event_review import EventReview

from .controlled import analyze
from .handover import inputs, passage
from .test_owner_correction import call, feedback

SOURCE = """镜01
黑衣人：“在吗？”
他敲门。

镜07
背景：旧屋临江。
拍摄：黑衣人就是林渡，禁止露脸。
场记：首镜他敲门。
镜01
黑衣人：“在吗？”
下集才开门。
片尾时长待定。"""


def candidate():
    categories = '剧本结构 剧情正文 剧情正文 剧本结构 背景设定 拍摄要求 连续性说明 剧本结构 剧情正文 跨集说明 待定事项'
    rows = [dict(excerpt=text, category=kind)
            for text, kind in zip(filter(None, SOURCE.splitlines()), categories.split(), strict=True)]
    for index, action in ((1, '询问在吗'), (2, '敲门'), (8, '询问在吗')):
        rows[index] = passage(rows[index]['excerpt'], action)
    return dict(classifications=rows)


@pytest.mark.parametrize('case', ['titles', 'note', 'unknown', 'duplicate', 'both_errors',
                                  'linked', 'subject', 'target', 'both'])
def test_titles(case):
    basis = inputs()
    basis.raw_text = SOURCE
    body = candidate()
    rows = body['classifications']
    if case in ('linked', 'subject', 'target', 'both'):
        rows[2] = passage('他敲门。', '敲门', participants=[
            dict(name='他', role='敲门者'), dict(name='门', role='被敲物')],
            relations=[dict(subject='他', kind='影响', target='门', status='成立')])
        link = rows[2]['events'][0]['relations'][0]
        if case in ('subject', 'both'):
            link['subject'] = '甲'
        if case in ('target', 'both'):
            link['target'] = '乙'
    if case == 'note':
        rows[2]['references_note'] = '以下摘录按原文排列'
    if case in ('unknown', 'both_errors'):
        rows[2]['unknown'] = 'X17'
    if case in ('duplicate', 'both_errors'):
        rows.insert(3, dict(excerpt='敲门。', category='剧情正文'))

    def submit(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == SOURCE
        return call('submit_events', request='one', body=body, final=False)

    def finish(request):
        assert feedback(request, 'submit_events')
        return json.dumps(dict(done=True))

    with analyze(basis, dict(done=True), shared=True, variant='E', candidate_requests=8,
                 rounds=[(submit, 'tool_calls')], final_reply=finish) as run:
        _, second = run.requests
        sent, = second['messages'][-2]['tool_calls']
        actual = json.loads(sent['function']['arguments'])['body']
        assert actual == body
        report = EventReview.from_response(basis, json.dumps(actual), 'stop', window=(0, len(SOURCE)))
        receipt = feedback(second, 'submit_events')
        print(case, receipt)
        if case == 'both_errors':
            # 离线对照：从实收候选去除结构问题后，定位才有机会检出重叠。
            del actual['classifications'][2]['unknown']
            offline = EventReview.from_response(basis, json.dumps(actual), 'stop', window=(0, len(SOURCE)))
            assert offline.location_checked and 'duplicate [15,18)' in offline.blocked
        if case in ('unknown', 'both_errors', 'duplicate'):
            assert receipt == {'blocked': report.blocked}
            assert report.location_checked == (case == 'duplicate')
            assert ('duplicate [15,18)' if case == 'duplicate' else 'classifications.2.unknown') in report.blocked
            assert run.result['status'] == 'failed' and run.after == run.before
            return
        assert report.location_checked and not report.blocked
        assert receipt['deviations'] == ([['classifications', 2, 'references_note']] if case == 'note' else [])
        assert 'references_note' not in json.dumps(run.after)
        result = run.result['result']
        assert run.after['understanding']['events'] == result['events']
        if case in ('titles', 'note'):
            assert receipt['complete'] and report.complete and result['applied']
            assert [e['start'] for e in result['events']] == [4, 14, 64]
            return
        assert [e['start'] for e in result['events']] == [4, 64]
        assert not receipt['stage']['complete'] and not result['goal']['complete']
        assert receipt['stage']['outcomes']['review'] == [[14, 18]]
        assert receipt['stage']['dependencies'][0]['index'] == 1
        assert result['applied']
        if case == 'linked':
            assert receipt['complete'] and report.complete and not receipt['issues']
            return
        assert not receipt['complete'] and receipt['stage']['pending_relations'] == [[2, 0, 0]]
        issue, = receipt['issues']
        assert issue['position'] == [2, 0, 0] and issue['source'] == [14, 18]
        assert issue['link'] == link
        sides = ('subject', 'target') if case == 'both' else (case,)
        assert issue['reasons'] == report.issues[0].reasons == dict.fromkeys(sides, '本事件缺少参与者')


def test_repair_shared_title():
    """同一任务只删除回执指出的未知字段，标题分类和镜号特征共用原处。"""
    basis = inputs()
    basis.raw_text = SOURCE
    body = candidate()
    rows = body['classifications']
    rows[0]['features'] = [dict(kind='镜号', detail='镜01', purpose='制作', duration='瞬时',
                                anchor='提及', quote='镜01', story_time='现在', layer='现实')]
    rows[2]['unknown'] = 'X17'

    def submit(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == SOURCE
        return call('submit_events', request='one', body=body, final=False)

    def correct(request):
        assert feedback(request, 'submit_events') == {'blocked': '结构拒绝：classifications.2.unknown'}
        sent, = request['messages'][-2]['tool_calls']
        actual = json.loads(sent['function']['arguments'])['body']
        assert actual == body
        del actual['classifications'][2]['unknown']
        result = call('submit_events', request='correct', body=actual, final=False)
        result[0]['id'] = 'correct'
        return result

    def finish(request):
        assert feedback(request, 'correct').get('complete')
        return json.dumps(dict(done=True))

    with analyze(basis, dict(done=True), shared=True, variant='E', candidate_requests=8,
                 rounds=[(submit, 'tool_calls'), (correct, 'tool_calls')], final_reply=finish) as run:
        saved = run.after['understanding']
        assert run.result['result']['applied']
        assert [e['start'] for e in saved['events']] == [4, 14, 64]
        assert [(f['kind'], f['start'], f['end']) for f in saved['features']] == [('镜号', 0, 3)]
