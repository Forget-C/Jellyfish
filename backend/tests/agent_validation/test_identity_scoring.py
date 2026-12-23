"""Q64 仅用合成对照校准评分，标准只在评估端构造。"""
from .identity_scoring import evaluate, from_reading, replay
from .story_scoring import Judgment, Rubric


def identity(anchors, *evidence):
    return Judgment(frozenset(anchors), '现在', '现实', frozenset(evidence))


def rubric():
    counter = ('反证', frozenset([9, 17]), 47, '两位小周同时离开')
    return Rubric('Q64-synthetic', '全文身份', (
        frozenset([identity([0, 17], counter, ('统一', frozenset([0, 17]), 25, '蒙面人就是甲班小周'))]),
        frozenset([identity([5, 43], ('统一', frozenset([5, 43]), 39, '仍是那枚铜印')),
                   identity([5, 43], ('统一', frozenset([5, 43]), 38, '，仍是那枚铜印'))]),
        frozenset([identity([9], counter)]),
        frozenset([identity([57])]),
    ), excluded=frozenset([identity([66])]))


def test_split_merge_missing_and_lucky_guess():
    result = evaluate(rubric(), [identity([0, 9]), identity([17]), identity([5]), identity([43]), identity([66])])
    assert result.omitted == {57}
    assert result.merged == {frozenset([0, 9])}
    assert result.split == {frozenset([0, 17]), frozenset([5, 43])}
    assert result.score.excluded == {identity([66])}
    assert result.score.precision == result.score.recall == 0
    guessed = evaluate(rubric(), [identity([0, 17]), identity([9]), identity([57]),
                                  identity([5, 43], ('统一', frozenset([5, 43]), 38, '，仍是那枚铜印'))])
    assert guessed.score.precision == guessed.score.recall == 0.5
    empty = evaluate(Rubric('empty', '空', ()), [])
    assert empty.score.precision is empty.score.recall is None


def test_synthetic_full_reading():
    import json
    from time import monotonic
    from uuid import uuid4

    from tests.simplification_baseline import BACKEND, workload
    from .controlled import CHAPTER, provider
    from .test_admission import execute

    assert not (BACKEND / '.env').exists()
    raw = '蒙面人取出铜印。\n乙班小周开门。\n甲班小周到场。\n蒙面人就是甲班小周。\n次场，仍是那枚铜印。\n两位小周同时离开。\n无名客敲门。墙上有画。'
    rows = [dict(unit=unit, name=name, excerpt=name, reason='独立行动或跨场出现',
                 attributes=dict(kind='object' if name == '铜印' else 'person'))
            for unit, name in [(1, '蒙面人'), (1, '铜印'), (2, '乙班小周'), (3, '甲班小周'), (5, '铜印'), (7, '无名客')]]
    first = dict(identities=rows, comparisons=[
        dict(left=2, right=5, unit=5, excerpt='仍是那枚铜印', reason='场记', basis='明示同一'),
        dict(left=3, right=4, unit=6, excerpt='两位小周同时离开', reason='同时在场', basis='明确不同')],
        recheck=[dict(left=1, right=4, unit=1, excerpt='蒙面人', reason='是否能辨认')])
    revision = dict(comparisons=[
        dict(left=1, right=4, unit=4, excerpt='蒙面人就是甲班小周', reason='后文揭示', basis='明示同一')])
    replies = iter((json.dumps(reply), 'stop') for reply in (first, revision))
    with workload(replies, worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        before = read()
        assert not before.get('source_identities')
        start = monotonic()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=before['basis_version']))
        task = execute(client, launch(), accepted)
        elapsed = monotonic() - start
        assert task['status'] == 'succeeded', task.get('error')
        saved = read()['understanding']['identity_reading']
        result = task['result']
        assert result['applied'] and saved == result['identity_reading']

    expected = rubric()
    requests = [receipt['request'] for receipt in receipts]
    assert expected.version not in str(requests)
    payload = json.loads(requests[0]['messages'][-1]['content'])
    assert not payload['identities']
    assert payload['units'] == [dict(unit=i, text=line) for i, line in enumerate(raw.splitlines(), 1)]
    feedback = json.loads(requests[1]['messages'][-1]['content'])
    assert feedback['correction'][0]['reason'] == '是否能辨认'
    assert '后文揭示' not in str(requests)
    used = result['budget']['task']['used']
    print('实收', len(receipts), '回执', used, '任务墙钟秒', elapsed)
    assert len(receipts) == used['requests'] == 2 and used['tools'] == 0
    assert saved['rounds_used'] == used['corrections'] == 1
    assert saved['corrections'][0]['moves'][0]['excerpt'] == '甲班小周'
    assert saved['corrections'][0]['evidence'][0]['start'] == 25
    initial, revised = [json.loads(r['response']['choices'][0]['message']['content']) for r in receipts]
    initial_score = evaluate(expected, from_reading(raw, replay(raw, initial)))
    assert initial_score.split == {frozenset([0, 17])}
    assert initial_score.score.precision == 3 / 5 and initial_score.score.recall == 3 / 4
    for stage in (replay(raw, initial, revised), saved):
        final = evaluate(expected, from_reading(raw, stage))
        assert final.score.precision == final.score.recall == 1

    no_counter = dict(saved, comparisons=[c for c in saved['comparisons'] if c['status'] != '反证'])
    assert evaluate(expected, from_reading(raw, no_counter)).score.recall == 0.5
    wrong = dict(comparisons=[dict(revised['comparisons'][0], unit=1, excerpt='蒙面人取出铜印')])
    assert evaluate(expected, from_reading(raw, replay(raw, initial, wrong))).score.recall == 0.75
