"""40 号独立输入与本地受控响应。"""
import json
from .controlled import analyze
from .handover import inputs, passage
from .test_owner_correction import call, feedback

SOURCE = ('工程师在仓库内。林渡把工程师的眼镜交给阿旧保管。阿旧误以为林渡拥有眼镜。'
          '镜七\n甲班小周说他取箱。\n镜七\n乙班小周说他锁门。')


def submit(request):
    assert '分别摘录支持和反驳' in request['messages'][-1]['content']
    rows = [
        passage('工程师在仓库内。', '工程师在仓库内'),
        passage('林渡把工程师的眼镜交给阿旧保管。', '林渡交眼镜给阿旧保管', participants=[
            dict(ref='lin', name='林渡', role='递交者', kind='person'),
            dict(ref='jiu', name='阿旧', role='接收方', kind='person'),
            dict(ref='item', name='眼镜', role='被递交物', kind='object')],
            relations=[dict(subject='eng', kind='owns', target='item', status='成立')]),
        passage('阿旧误以为林渡拥有眼镜。', '阿旧误认归属',
                beliefs=[dict(character='阿旧', belief='林渡拥有眼镜')])]
    for team, action, target in [('甲', '取箱', 'i5'), ('乙', '锁门', 'i6')]:
        rows.append(dict(excerpt='镜七', category='剧本结构'))
        quote = f'{team}班小周说他{action}。'
        row = passage(quote, f'{team}班小周说要{action}', participants=[dict(name='他', role='说话者')])
        row['references'] = [dict(excerpt='他', role='说话者', targets=[target],
                                  certainty='已确定', reason='同句班别', evidence=[quote])]
        rows.append(row)
    return call('submit_events', request='first', body=dict(classifications=rows), final=False)


def execute():
    """全文等待已核对身份，缺端才查原文。复核不读评分表。"""
    basis = inputs(True)
    basis.raw_text = SOURCE
    for start in [SOURCE.index('小周'), SOURCE.rindex('小周')]:
        basis.identities.append(dict(id=f'person-{start}', name='小周', excerpt='小周',
                                     start=start, end=start + 2))

    def read(request):
        assert json.loads(request["messages"][1]["content"])["raw_text"] == SOURCE
        return '误认', call('load_source_method')

    def query(request):
        receipt = feedback(request, 'submit_events')
        assert receipt["issues"][0]['link']['subject'] == 'eng'
        return call('search_source', query='工程师')

    def correct(request):
        matches = feedback(request, 'search_source')['matches']
        assert any('工程师的眼镜' in row['context'] for row in matches)
        receipt = feedback(dict(messages=request['messages'][:-2]), 'submit_events')
        ref = next(k for k, path in receipt['refs'].items() if path == [1, 0, 'event'])
        return call('edit_event', request='repair', ref=ref, add='participants', final=False,
                    value=dict(ref='eng', name='工程师', role='仅被谈论', kind='person'))

    def review(request):
        receipt = feedback(request, 'edit_event')
        assert not receipt['issues']
        ref = next(k for k, path in receipt['refs'].items() if path == [1, 0, 'event'])
        return call('edit_event', request='review', ref=ref, add='ownership_review',
                    value=dict(source=2, actor='阿旧', subject='lin', target='item',
                               stance=request['messages'][-8]['content']))

    steps = [read, submit, query, correct, review]
    with analyze(basis, dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                 variant='E', candidate_requests=8, limits={'operation': {'requests': 8}},
                 rounds=[(step, 'tool_calls') for step in steps],
                 final_reply=lambda _: '{"done": true}') as run:
        return run
