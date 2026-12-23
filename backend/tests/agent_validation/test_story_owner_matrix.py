"""S02c 第 32 票。章节采用与所有权语义分别记录。"""
import pytest

from .handover import inputs, passage
from .story_handover import story_candidate
from .test_story_delivery import deliver
from .controlled import analyze
from .test_owner_correction import call, feedback


@pytest.mark.parametrize('state', ['empty', 'unmerged', 'merged'])
def test_owner_matrix(state):
    run, receipt, _ = deliver(story_candidate(), state=state)
    assert not receipt['issues']
    result = run.result['result']
    assert result['events'] == run.after['understanding']['events']
    assert result['goal']['complete'] == (state == 'merged')
    assert result.get('pending_events', []) == receipt['stage']['dependencies']
    if state == 'merged':
        assert result['events'][1]['relations'][0]['subject'] == 'eng'
    elif state == 'unmerged':
        assert result['pending_relations'] == [[1, 0, 0]]
        assert result['events'][1]['action'] == '林渡递眼镜给阿旧'
        assert not result['events'][1].get('relations')
    else:
        assert [event['start'] for event in result['events']] == [0, 22, 34]
        assert '林渡：身份缺失或同名冲突' in result['pending_events'][0]['reasons']


@pytest.mark.parametrize('state', ['empty', 'unmerged', 'merged'])
@pytest.mark.parametrize('case', ['lin', 'conflict'])
def test_wrong_owner(state, case):
    run, receipt, _ = deliver(owner_candidate(case), state=state)
    result = run.result['result']
    assert result['events'] == run.after['understanding']['events']
    assert result.get('pending_events', []) == receipt['stage']['dependencies']
    if case == 'conflict':
        assert {tuple(i['position']) for i in receipt['issues']} == {(1, 0, 0), (1, 0, 1)}
        assert all(i['reasons'] == {'relation': '同一事件的关系成立与否定冲突'} for i in receipt['issues'])
        assert not result['goal']['complete']
        assert not any(e.get('relations') for e in result['events'])
    elif state == 'empty':
        assert not result['goal']['complete']
        assert [e['start'] for e in result['events']] == [0, 22, 34]
    else:
        assert not result['goal']['complete']
        assert receipt['stage']['review_required'] == [[1, 0, 0]]
        assert not result['events'][1].get('relations')


def owner_candidate(case):
    body = story_candidate()
    event = body['classifications'][1]['events'][0]
    # 工程师没有其他动作职责，移去唯一关联时不再列入参与者。
    event['participants'].pop()
    link, = event['relations']
    link['subject'] = 'lin'
    if case == 'conflict':
        event['relations'].append(dict(link, status='否定'))
    return body


@pytest.mark.parametrize('state', ['empty', 'unmerged', 'merged'])
@pytest.mark.parametrize('case', ['namesake', 'other_event', 'other_item', 'stale'])
def test_mismatched_ownership_reference(state, case):
    basis, body = reference_candidate(state, case)
    run, receipt, _ = deliver(body, state=state, basis=basis)
    if case == 'stale':
        assert receipt['blocked']
        assert run.result['status'] == 'failed' and run.before == run.after
        return
    issue, = receipt['issues']
    side = 'target' if case == 'other_item' else 'subject'
    assert issue['reasons'] == {side: '本事件缺少参与者'}
    assert issue['position'] == [1, 0, 0] and issue['source'] == [8, 22]
    result = run.result['result']
    assert result['applied'] and not result['goal']['complete']
    assert result['pending_relations'] == [[1, 0, 0]]
    assert result.get('pending_events', []) == receipt['stage']['dependencies']
    assert result['events'] == run.after['understanding']['events']
    assert not any(e.get('relations') for e in result['events'])
    starts = {'empty': [0, 22, 34], 'unmerged': [0, 8, 22, 34, 46], 'merged': [0, 8, 22, 34, 46]}
    assert [e['start'] for e in result['events']] == starts[state]


def reference_candidate(state, case):
    """固定另一场交接，分别替换一端或破坏原文定位。"""
    basis = inputs(state != 'empty')
    extra = '另一位工程师把另一副眼镜递给小张。'
    basis.raw_text = basis.model_dump()['raw_text'] + extra
    body = story_candidate()
    participants = []
    for ref, name, role, kind in [('second', '工程师', '递交者', 'person'),
                                  ('glasses', '眼镜', '被递交物', 'object'),
                                  ('zhang', '小张', '接收方', 'person')]:
        participants.append(dict(ref=ref, name=name, role=role, kind=kind))
        if basis.identities:
            start = 46 + extra.index(name)
            basis.identities.append(dict(id=ref, name=name, excerpt=name, start=start, end=start + len(name)))
    rows = body['classifications']
    rows.append(passage(extra, '另一位工程师递交另一副眼镜', participants=participants))
    link, = rows[1]['events'][0]['relations']
    if case == 'stale':
        rows[1]['excerpt'] = '林渡把眼镜递给阿旧。'
    elif case == 'other_item':
        link['target'] = 'glasses'
    else:
        link['subject'] = 'second' if case == 'namesake' else 'zhang'
    return basis, body


@pytest.mark.parametrize('variant', ['C', 'D'])
@pytest.mark.parametrize('delivery,reply', [('stop', ''), ('length', '{"done": true')])
def test_missing_owner_review(variant, delivery, reply):
    submit = call('submit_events', request='one', body=owner_candidate('lin'))
    with analyze(inputs(True), dict(done=True), shared=True, merge_owner=True, verify_scope=True,
                 variant=variant, candidate_requests=8, rounds=[(submit, 'tool_calls')],
                 delivery=delivery, final_reply=lambda _: reply,
                 raw_response=reply if delivery == 'stop' else None) as run:
        receipt = feedback(run.requests[1], 'submit_events')
        assert not receipt['issues'] and receipt['stage']['review_required'] == [[1, 0, 0]]
        result = run.result['result']
        assert len(run.requests) == 2
        assert '复核' in result['correction_stop']
        assert not result['goal']['complete']
        assert result['events'] == run.after['understanding']['events']
        assert result['events'][1]['action'] == '林渡递眼镜给阿旧'
        assert not result['events'][1].get('relations')
