"""按实际选段授权，全文只作上下文。"""

import pytest

from app.services.chapters.script_operations import repair_scope


@pytest.mark.parametrize('quotes', [['灯，', '\n亮'], ['灯，\n', '，\n亮'], ['灯，\n亮']])
def test_only_selected_union_is_writable(quotes):
    scope = repair_scope('左灯，\n亮右', [{'excerpt': quote} for quote in quotes])
    assert scope.writable == [(1, 5)]
    for result in ['左加灯，\n亮右', '左灯，\n亮加右', '左，\n右', '左灯。亮右', '左右']:
        assert scope.allows(result)
    for result in ['加左灯，\n亮右', '左灯，\n亮右加', '灯，\n亮右', '左灯，\n亮']:
        assert not scope.allows(result)


def test_gap_including_punctuation_and_newline_is_protected():
    scope = repair_scope('甲，\n乙', [{'excerpt': '乙'}, {'excerpt': '甲'}])
    assert scope.allows('丙，\n丁')
    for result in ['丙丁', '丙。\n丁', '丙，丁', '丙？丁']:
        assert not scope.allows(result)


def test_same_words_elsewhere_are_not_selected():
    scope = repair_scope('他走。他走！', [{'excerpt': '他走！', 'instruction': '连同前句改写'}])
    assert scope.allows('他走。他留！')
    assert not scope.allows('他留。他走！')


@pytest.mark.parametrize(('quote', 'reason'), [('哈哈', '多处'), ('无', '找不到'), ('', '空')])
def test_uncertain_input_is_not_authorization(quote, reason):
    with pytest.raises(ValueError, match=reason):
        repair_scope('哈哈哈', [{'excerpt': quote}])


def test_moved_gap_cannot_authorize_deleting_the_original_gap():
    scope = repair_scope('甲甲甲，乙乙乙', [{'excerpt': '甲甲甲'}, {'excerpt': '乙乙乙'}])
    assert not scope.allows('甲甲甲乙乙乙，')
