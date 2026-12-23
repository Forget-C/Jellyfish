"""整组同异核对使用模型给定的语义分类，不根据原句关键词作判断。"""
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute
from app.core.contracts.source_analysis import AnalysisInput
from app.services.chapters.identity_reading import Roster, verify_roster
from app.services.story_facts.source_units import source_units

LINES = ['白衣人就是医生。', '林渡接着医生的独有动作。', '医生停下。', '护士走开。', '白衣人与林渡各自开车。']
TEXT = '\n'.join(LINES)
PEOPLE = [dict(name=name, excerpt=name, unit=i, reason='独立行动', attributes=dict(kind='person'))
          for i, name in enumerate(['白衣人', '林渡', '医生', '护士'], 1)]
LINKS = [dict(left=1, right=3, unit=1, excerpt=LINES[0], reason='明示', basis='明示同一'),
         dict(left=2, right=3, unit=2, excerpt=LINES[1], reason='无间断', basis='独有连续动作')]


def review(links, manual=(), text=TEXT):
    inputs = AnalysisInput(raw_text=text, explanations=[], classifications=[], decisions=[],
                           identities=list(manual), authorized=[[0, len(text)]])
    return verify_roster(inputs, list(source_units(text).values()), Roster(identities=PEOPLE, comparisons=links))


def test_indirect_identity_preserves_both_links_and_independent_person():
    result = review(LINKS)
    assert [row['name'] for row in result['identities']] == ['白衣人', '护士']
    assert [row['excerpt'] for row in result['comparisons']] == LINES[:2]
    assert [row['excerpt'] for row in result['identities'][0]['aliases']] == ['林渡', '医生']


def test_conflict_via_third_party_preserves_all_candidates():
    for basis in ['明确不同', '同时独立行动']:
        conflict = dict(left=1, right=2, unit=5, excerpt=LINES[4], reason='各自驾驶', basis=basis)
        result = review([*LINKS, conflict])
        assert [r['name'] for r in result['identities']] == ['白衣人', '林渡', '医生', '护士']
        assert result['comparisons'][-1]['status'] == '反证'
        assert result['comparisons'][0]['status'] == '暂时独立'
        assert '医生' in result['questions'][0]['reason'] and not result['complete']


def test_manual_anchors_cannot_be_merged_via_another_name():
    manual = [dict(id=name, start=TEXT.index(name), end=TEXT.index(name)+len(name), excerpt=name)
              for name in ['白衣人', '林渡']]
    manual[0]['references'] = [dict(excluded=['林渡'])]
    result = review(LINKS, manual)
    assert len(result['identities']) == 4 and '人工' in result['questions'][0]['reason']


def test_weak_or_ambiguous_basis_is_neither_support_nor_counter():
    cases = {'共有制服': '白衣人与医生都穿白衣。', '同名': '白衣人与医生都叫林渡。',
             '相同职业': '白衣人也在行医。', '共用物件': '白衣人用过医生的钥匙。',
             '依据不足': '白衣人路过。', '误认': '有人错把白衣人当医生。',
             '镜像': '白衣人在镜中看见医生。', '分身': '白衣人疑似医生的分身。',
             '不同时间': '白衣人出现在医生离开十年后。'}
    for basis, line in cases.items():
        link = dict(LINKS[0], basis=basis, excerpt=line, reason='仍需核实')
        result = review([link, LINKS[1]], text=TEXT.replace(LINES[0], line))
        assert [r['name'] for r in result['identities']] == ['白衣人', '林渡', '护士']
        assert result['comparisons'][0]['status'] == '待核对'
        assert basis in result['questions'][0]['reason']
        assert not result['complete']


def test_worker_rechecks_ambiguous_scene_and_returns_targeted_review():
    assert not (BACKEND / '.env').exists()
    call = dict(type='function', id='check', function=dict(name='search_source', arguments=json.dumps(dict(query='各自开车'))))
    contrast = dict(left=1, right=2, unit=5, excerpt=LINES[4], reason='驾驶场景可能在不同时间',
                    basis='不同时间', condition='需要核对是否同时')
    candidate = dict(identities=PEOPLE, comparisons=[*LINKS, contrast])
    replies = [([call], 'tool_calls'), (json.dumps(candidate), 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=TEXT, expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        assert len(receipts) == 2
        messages = receipts[0]['request']['messages']
        assert 'comparisons' in messages[0]['content']
        assert [u['text'] for u in json.loads(messages[-1]['content'])['units']] == LINES
        feedback = json.loads(receipts[1]['request']['messages'][-1]['content'])
        assert LINES[4] in feedback['matches'][0]['context']
        reading = read()['understanding']['identity_reading']
        assert reading == task['result']['identity_reading']
        assert len(reading['identities']) == 4 and not reading['complete']
        assert reading['comparisons'][-1]['condition'] == '需要核对是否同时'
        assert '医生' in reading['questions'][-1]['reason']


def test_repeated_source_does_not_independently_support_bridge():
    result = review([LINKS[0], dict(LINKS[0], left=2)])
    assert not result['complete'] and len(result['identities']) == 4
    assert '独立' in result['questions'][0]['reason']


def test_edit_relocates_both_targets_and_marks_lost_contrast():
    from app.services.chapters.revision import relocate

    contrast = dict(left=1, right=2, unit=5, excerpt=LINES[4], reason='各自驾驶', basis='同时独立行动')
    reading = review([*LINKS, contrast])
    after = '开场。\n' + '\n'.join(LINES[:4])
    moved = relocate(dict(identity_reading=reading), TEXT, after)['identity_reading']
    conflict = moved['comparisons'][-1]
    assert conflict.get('needs_review')
    for target in (conflict['left'], conflict['right']):
        assert after[target['start']:target['end']] == target['excerpt']


@pytest.mark.parametrize('change', [dict(right=1), dict(right=5), dict(excerpt='不存在'), dict(basis='猜测')])
def test_invalid_comparison_cannot_merge_candidates(change):
    with pytest.raises(ValueError):
        review([dict(LINKS[0], **change)])


def test_creator_cannot_merge_through_disputed_third_identity():
    assert not (BACKEND / '.env').exists()
    conflict = dict(left=1, right=2, unit=5, excerpt=LINES[4], reason='分别开车', basis='同时独立行动')
    reply = json.dumps(dict(identities=PEOPLE, comparisons=[*LINKS, conflict]))
    with workload(iter([(reply, 'stop')]), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=TEXT, expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded' and task['result']['applied'], task
        current = read()
        first, _, third, _ = current['understanding']['identity_reading']['identities']
        request = dict(identity_changes=[dict(source=first['id'], target=third['id'], reason='同一人')],
                       expected_basis_version=current['basis_version'])
        preview = client.post(CHAPTER + '/identity-preview', json=request).raise_for_status().json()['data']
        assert not preview['confirmation']
        assert any(c['reference']['excerpt'] == LINES[4] for c in preview['conflicts'])
        assert client.patch(CHAPTER, json=request).status_code == 409
        assert read()['understanding'] == current['understanding']
        assert len(receipts) == 1
