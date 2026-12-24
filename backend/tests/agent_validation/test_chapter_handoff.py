"""V1 给定直接用途及采用记录，不产生制作任务。"""
from copy import deepcopy

import pytest

from app.services.chapters.handoff import chapter_handoff

RAW = '青年林渡进门。他停步，不露脸。来者身份有意留白。'


def quote(word):
    start = RAW.index(word)
    return dict(start=start, end=start + len(word), excerpt=word)


def chapter():
    role = dict(quote('青年林渡'), id='young', name='青年', scope='开场')
    person = dict(quote('林渡'), id='a', name='林渡', roles=[role])
    reference = dict(quote('他'), targets=['a'], certainty='已确定', concealed=True,
                     evidence=[quote('青年林渡'), quote('不露脸')])
    blank = dict(quote('来者'), targets=[], origin='原文明示', certainty='有意留白',
                 evidence=[quote('身份有意留白')])
    return dict(id='chapter', raw_text=RAW, understanding=dict(
        identity_reading=dict(complete=True, identities=[person]),
        references=[reference, blank]))


def test_script_needs_full_reading_and_only_dependent_references():
    saved = chapter()
    state = saved['understanding']
    needs = [(quote('他'), '唯一主体'), (quote('来者'), '保留留白')]
    result = chapter_handoff(saved, '生成剧本', references=needs)
    assert not result.gaps and result.references[0].concealed
    assert result.references[0].targets == ('a',) and not result.references[1].targets
    assert result.identities[0]['name'] == '林渡'
    assert chapter_handoff(saved, '生成剧本', references=[(quote('他'), '具体阶段')]).gaps
    state['references'][0].update(certainty='多候选', targets=['a', 'b'])
    assert chapter_handoff(saved, '生成剧本', references=needs).gaps
    assert not chapter_handoff(saved, '生成剧本', references=needs[1:]).gaps
    state['identity_reading']['complete'] = False
    assert chapter_handoff(saved, '生成剧本').gaps


@pytest.mark.parametrize('operation', ['专业拍摄设计', '自动分镜', '纯文字分镜'])
def test_only_the_adopted_basis_can_qualify(operation):
    current = chapter()
    old = deepcopy(current)
    confirmed = chapter_handoff(current, '生成剧本').identities[0]
    current['understanding']['confirmations'] = [dict(confirmed, confirmed=True)]
    current['raw_text'] += '另起一场。'
    assert chapter_handoff(current, operation).gaps
    assert not chapter_handoff(current, operation, adopted=current).gaps
    before = deepcopy(old)
    waiting = chapter_handoff(current, operation, adopted=old)
    assert waiting.gaps and waiting.can_confirm and waiting.changed
    assert old == before
    old['understanding']['confirmations'] = [dict(confirmed, confirmed=True)]
    assert not chapter_handoff(current, operation, adopted=old).gaps
    old['understanding']['identity_reading']['identities'][0]['needs_review'] = True
    missing = chapter_handoff(current, operation, adopted=old)
    assert missing.gaps and not missing.can_confirm
    assert chapter_handoff(current, operation, adopted=dict(current, id='foreign')).gaps


@pytest.mark.parametrize('operation', ['提前建章', '普通保存', '查看历史', '创建章节画布', '独立试拍', '按原依据恢复'])
def test_no_extra_prerequisite(operation):
    assert not chapter_handoff({}, operation).gaps


def test_select_only_requested_material_and_reject_stale_sources():
    saved = chapter()
    state = saved['understanding']
    state['references'][0].update(role_id='young')
    state.update(source_mentions=[dict(quote('林渡'), kind='姓名', candidates=['未采用'])],
                 classifications=[dict(quote('不露脸'), category='拍摄要求', exclude=['分镜设计'], id='c')],
                 raw_reply='未采用', tool_history='未采用')
    needs = dict(references=[(quote('他'), '具体阶段')], classifications=['c'], mentions=[quote('林渡')])
    result = chapter_handoff(saved, '生成剧本', **needs)
    assert not result.gaps and '未采用' not in repr(result)
    assert result.roles[0]['role_id'] == 'young'
    assert result.classifications[0]['exclude'] == ['分镜设计']
    assert result.mentions == [dict(quote('林渡'), kind='姓名')]
    result = chapter_handoff(saved, '生成剧本')
    assert not (result.roles or result.classifications or result.mentions)
    state['classifications'][0]['needs_review'] = True
    state['source_mentions'][0]['excerpt'] = '周宁'
    result = chapter_handoff(saved, '生成剧本', **needs)
    assert len(result.gaps) == 2 and not result.mentions and not result.classifications


def test_only_direct_uses_receive_change_notice():
    from app.services.chapters.handoff import affected_consumers

    old = chapter()
    current = deepcopy(old)
    current['understanding']['references'][0].update(concealed=False)
    uses = {'剧本': dict(references=[(quote('他'), '身份')]), '画布': dict(references=[(quote('来者'), '保留留白')])}
    original = deepcopy(uses)
    assert affected_consumers(old, current, uses) == ['剧本']
    assert uses == original and old['understanding']['references'][0]['concealed']
    assert not affected_consumers(old, old, uses)


def test_changed_identity_affects_only_its_readers():
    from app.services.chapters.handoff import affected_consumers

    old = chapter()
    current = deepcopy(old)
    current['understanding']['identity_reading']['identities'][0]['name'] = '林医生'
    uses = {'剧本': dict(identities=['a']), '画布': dict(references=[(quote('他'), '身份')]),
            '独立画布': dict(references=[(quote('来者'), '保留留白')])}
    assert affected_consumers(old, current, uses) == ['剧本', '画布']


def test_no_empty_list_or_incomplete_adoption_bypass():
    saved = chapter()
    for adopted in [dict(id='chapter'), dict(saved, understanding=dict(identity_reading=dict(complete=True)))]:
        result = chapter_handoff(saved, '自动分镜', adopted=adopted)
        assert result.gaps and not result.can_confirm
    with pytest.raises(ValueError):
        chapter_handoff(saved, '未知')


def test_manual_exclusion_survives_delivery_without_sharing_mutable_decisions():
    saved = chapter()
    ref = dict(quote('他'), excluded=['c'])
    people = [dict(quote('青年'), name='青年人', id='b', references=[ref]),
              dict(quote('来者'), name='来者', id='c')]
    saved.update(source_identities=people)
    saved['understanding'].update(identities=people)
    result = chapter_handoff(saved, '生成剧本', references=[(quote('他'), '身份')])
    use, = result.references
    assert not result.gaps and use.targets == ('b',)
    assert use.excluded == ('c',) and use.origin == '人工决定'
    result.identities[0]['name'] = '修改结果'
    assert people[0]['name'] == '青年人'


def test_outline_edit_does_not_revise_adopted_material():
    from app.services.chapters.handoff import affected_consumers

    adopted = chapter()
    person, = chapter_handoff(adopted, '生成剧本').identities
    adopted['understanding']['confirmations'] = [dict(person, confirmed=True)]
    original = deepcopy(adopted)
    current = deepcopy(adopted)
    current['understanding']['outline'] = dict(summary='来者就是林渡。', events=[], manual=True)
    uses = {'剧本': dict(identities=['a']), '方案': dict(references=[(quote('他'), '身份')]),
            '画布': dict(references=[(quote('来者'), '保留留白')])}
    assert not affected_consumers(adopted, current, uses)
    assert chapter_handoff(current, '生成剧本', references=[(quote('来者'), '唯一主体')]).gaps
    for operation in ('专业拍摄设计', '自动分镜'):
        result = chapter_handoff(current, operation, adopted=adopted, **uses['方案'])
        assert not result.gaps and not result.changed
    assert adopted == original
