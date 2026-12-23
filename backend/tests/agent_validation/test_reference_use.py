"""给定下游需要，从本次章节回读逐处判断，不创建事件。"""
from app.services.chapters.reference_use import reference_use

RAW = '林渡和周宁进屋。他拿走自己的手机，桌上有灯。来者停步。'


def quote(word):
    start = RAW.index(word)
    return dict(start=start, end=start + len(word), excerpt=word)


def test_only_dependent_uses_wait():
    people = [dict(quote(name), id=name) for name in ('林渡', '周宁')]
    row = dict(quote('他'), targets=['林渡', '周宁'], certainty='多候选',
               evidence=[quote('林渡和周宁进屋')], reason='两人同时进屋')
    chapter = dict(raw_text=RAW, source_identities=people, understanding=dict(references=[row]))
    for need in ('唯一主体', '归属', '持有', '特征', '影响未明'):
        result = reference_use(chapter, quote('他'), need)
        assert result.status == '依赖未决' and result.reason and not result.targets
    assert '影响' in result.reason
    assert reference_use(chapter, quote('桌上有灯'), '独立原句').status == '可用'
    assert reference_use(chapter, quote('来者'), '身份').status == '未处理'
    assert row['targets'] == ['林渡', '周宁']
    row.update(certainty='已确定', targets=['林渡'])
    assert reference_use(chapter, quote('他'), '唯一主体').targets == ('林渡',)
    assert reference_use(chapter, quote('来者'), '身份').status == '未处理'


def test_identity_never_invents_a_stage_or_members():
    person = dict(quote('林渡'), id='a', roles=[dict(quote('林渡'), id='young')])
    row = dict(quote('他'), certainty='已确定', targets=['a'], evidence=[quote('林渡')])
    chapter = dict(raw_text=RAW, understanding=dict(identity_reading=dict(identities=[person]), references=[row]))

    def read(need):
        return reference_use(chapter, quote('他'), need)

    assert read('身份').targets == ('a',)
    assert read('具体阶段').status == '依赖未决'
    row.update(role_id='young')
    assert read('具体阶段').role_id == 'young'
    row.update(scope='部分成员未知')
    assert not read('完整成员').targets and not read('唯一主体').targets
    row.update(scope='群体本身')
    assert not read('完整成员').targets and not read('唯一主体').targets
    row.update(scope='成员')
    person.update(needs_review=True)
    assert read('身份').status == '依赖未决'


def test_only_explicit_blank_can_be_preserved():
    row = dict(quote('来者'), targets=[], certainty='有意留白', origin='模型推断', evidence=[quote('来者停步')])
    chapter = dict(raw_text=RAW, understanding=dict(references=[row]))
    assert reference_use(chapter, quote('来者'), '保留留白').status == '依赖未决'
    row.update(origin='原文明示')
    assert reference_use(chapter, quote('来者'), '保留留白').evidence == (quote('来者停步'),)
    assert reference_use(chapter, quote('来者'), '唯一主体').status == '依赖未决'
    row['evidence'][0].update(needs_review=True)
    assert reference_use(chapter, quote('来者'), '保留留白').status == '依赖未决'


def test_unsubstantiated_automatic_reference_is_not_ready():
    row = dict(quote('他'), certainty='已确定', targets=['a'], evidence=[])
    chapter = dict(raw_text=RAW, source_identities=[dict(quote('林渡'), id='a')],
                   understanding=dict(references=[row]))
    assert reference_use(chapter, quote('他'), '身份').status == '依赖未决'


def test_reject_unknown_need_and_moved_quote():
    import pytest

    with pytest.raises(ValueError, match='未知取材需要'):
        reference_use(dict(raw_text=RAW), quote('他'), '未知用途')
    assert reference_use(dict(raw_text='前言' + RAW), quote('他'), '独立原句').status == '依赖未决'


def test_new_counterevidence_pauses_manual_reference_without_rewriting_it():
    direct = dict(quote('来者'), targets=['林渡'], excluded=['周宁'])
    dependent = dict(quote('他'), targets=['林渡'], evidence=[quote('来者')])
    person = dict(quote('林渡'), id='林渡', references=[direct, dependent])
    conflict = dict(quote('来者'), question=dict(kind='新反证', counterevidence=[quote('周宁进屋')]))
    chapter = dict(raw_text=RAW, source_identities=[person], understanding=dict(source_mentions=[conflict]))
    for review in ({}, dict(action='保留原值', paused=True), dict(action='暂缓', paused=True)):
        conflict.update(review=review)
        for word in ('他', '来者'):
            assert reference_use(chapter, quote(word), '身份').status == '依赖未决'
    assert direct == dict(quote('来者'), targets=['林渡'], excluded=['周宁'])
    conflict.update(review=dict(action='补充解释', explanation='前文另一个人已经离开', paused=False))
    assert reference_use(chapter, quote('来者'), '身份').targets == ('林渡',)
    conflict.update(review=dict(action='纠正', target='林渡', excluded=True, paused=False))
    assert reference_use(chapter, quote('来者'), '身份').status == '依赖未决'
