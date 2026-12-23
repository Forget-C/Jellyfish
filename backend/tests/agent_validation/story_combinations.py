"""冻结的联合提交和未完成候选。实际工具、限额和采用均交由章节任务。"""
import json

from .controlled import analyze
from .handover import inputs, passage
from .story_handover import story_candidate
from .test_owner_correction import call, feedback


def sample():
    """交接稿追加无事件关系、独立外观、必要指代和因果。返回新副本。"""
    basis = inputs(True)
    body = story_candidate()
    rows = body['classifications']
    handover = rows[1]['events'][0]
    handover['participants'].pop()
    for name, detail, kind in [('林渡', '林渡拥有铜表', '关系'),
                               *((f'灯{i}号', '红色', '颜色') for i in range(20))]:
        feature = dict(anchor='提及', quote=name, kind=kind, detail=detail, purpose='辨认',
                       duration='长期', story_time='现在', layer='现实')
        rows.append(dict(excerpt='林渡拥有铜表。' if kind == '关系' else f'{name}为红色。',
                         category='背景设定', features=[feature]))
    rows.append(passage('林渡自述他要走。', '林渡表示要走', participants=[
        dict(name='他', role='离开者')]))
    rows[-1]['references'] = [dict(excerpt='他', role='离开者', targets=['i2'],
                                   certainty='已确定', reason='林渡自述', evidence=['林渡自述他要走。'])]
    rows.append(passage('电池过热导致关机。', '电池过热导致关机'))
    basis.raw_text = ''.join(row['excerpt'] for row in rows)
    return basis, body


def compare(strategy):
    """仅按实收问题修正，C 还要求补查确实送达。"""
    basis, body = sample()
    submit = call('submit_events', request='first', body=body, final=False)
    rounds = [(submit, 'tool_calls')]

    if strategy == 'B':
        def actions(_request):
            draft = [dict(action=event['action'], participants=event.get('participants', []))
                     for row in body['classifications'] for event in row.get('events', [])]
            return json.dumps(draft, ensure_ascii=False), call('load_source_method')

        def complete(request):
            draft = iter(json.loads(request['messages'][-2]['content']))
            assert '分别摘录支持和反驳' in request['messages'][-1]['content']
            for row in body['classifications']:
                for event in row.get('events', []):
                    event.update(next(draft))
            return call('submit_events', request='first', body=body, final=False)

        rounds = [(actions, 'tool_calls'), (complete, 'tool_calls')]

    def query(request):
        if feedback(request, 'submit_events')['issues'][0]['link']['subject'] == 'eng':
            return call('search_source', query='工程师')
        return []

    if strategy == 'C':
        rounds.append((query, 'tool_calls'))

    def correct(request):
        if strategy == 'C':
            matches = feedback(request, 'search_source')['matches']
            assert any('工程师的眼镜' in row['context'] for row in matches)
            request = dict(messages=request['messages'][:-2])
        receipt = feedback(request, 'submit_events')
        assert receipt['issues'][0]['position'] == [1, 0, 0]
        ref = next(key for key, path in receipt['refs'].items() if path == [1, 0, 'event'])
        return call('edit_event', request='repair', ref=ref, add='participants', final=False,
                    value=dict(ref='eng', name='工程师', role='仅被谈论', kind='person'))

    with analyze(basis, {'done': True}, shared=True, merge_owner=True, verify_scope=True, variant='E',
                 candidate_requests=8, limits={'operation': {'requests': 8}},
                 rounds=[*rounds, (correct, 'tool_calls')], final_reply=lambda _: '{"done": true}') as run:
        return run
