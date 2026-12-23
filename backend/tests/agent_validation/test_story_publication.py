"""T22、T23、T27～29 仅核对指定判断的使用资格。"""

from dataclasses import replace

from app.services.story_facts.publication import Basis, Access, review_access


SAVED = Basis('一章', '正文1', '正式1', '曾任职', '三月', frozenset({'工牌'}))
CURRENT = replace(SAVED, revision='重析2', claim='曾任主管')
DRAFT = replace(CURRENT, text='草稿3', revision='草稿重析3')
ACCESS = Access(saved=SAVED, current=CURRENT, draft=DRAFT, authorized=True)


def test_reanalysis_and_draft_are_local_to_their_inputs():
    for item in (CURRENT, DRAFT):
        assert review_access(item, ACCESS, '本章', text=item.text).value == item
        assert not review_access(item, ACCESS, '跨章').value
        assert not review_access(item, ACCESS, '正式历史').value
    assert not review_access(DRAFT, ACCESS, '本章', text=CURRENT.text).value
    assert review_access(SAVED, ACCESS, '跨章').value == SAVED
    assert review_access(SAVED, ACCESS, '正式历史').value == SAVED


def test_retention_follows_evidence_and_confirmation_only_affects_one_submission():
    retained = replace(ACCESS, retained=frozenset({replace(SAVED, revision='旧版')}))
    assert review_access(SAVED, retained, '跨章').value == SAVED
    for use in ('入图', '追加出处'):
        assert not review_access(SAVED, retained, use).value
        assert not review_access(SAVED, ACCESS, use, chapter_only=True).value
        assert review_access(SAVED, ACCESS, use).value == SAVED
        independent = replace(SAVED, origins=frozenset({'任命书'}))
        assert review_access(independent, replace(retained, saved=independent), use).value
        assert not review_access(CURRENT, ACCESS, use).value


def test_access_denial_hides_even_the_reason_for_missing_data():
    import pytest

    for state in ('无资料', '无匹配', '读取失败', '截断', '失效', '已撤回'):
        access = replace(ACCESS, state=state)
        result = review_access(SAVED, access, '跨章')
        assert result.status == state and result.value is None
        denied = review_access(SAVED, replace(access, authorized=False), '跨章')
        assert denied.status == '无权' and denied.value is None
    with pytest.raises(ValueError, match='资料状态'):
        review_access(SAVED, replace(ACCESS, state='未知'), '跨章')


def test_late_submission_cannot_restore_obsolete_records_or_override_manual_choice():
    access = replace(ACCESS, task='甲')
    for item in (CURRENT, DRAFT):
        assert review_access(item, access, '提交', text=item.text, task='甲').value == item
    for item, context, task in (
        (CURRENT, access, '乙'),
        (CURRENT, replace(access, authorized=False), '甲'),
        (replace(CURRENT, text='旧版'), access, '甲'),
        (SAVED, access, '甲'),
        (DRAFT, replace(access, draft=None), '甲'),
        (CURRENT, replace(access, manual=True), '甲'),
    ):
        assert not review_access(item, context, '提交', text=item.text, task=task).value
    assert review_access(CURRENT, replace(access, manual=True), '本章', text=CURRENT.text).value


def test_batch_uses_only_initial_evidence_in_its_proven_scope():
    later = replace(SAVED, revision='同批新判断')
    access = replace(ACCESS, initial=frozenset({SAVED}))
    for order in ((later, SAVED), (SAVED, later)):
        visible = [item for item in order
                   if review_access(item, replace(access, saved=item), '跨章').value]
        assert visible == [SAVED]
    assert not review_access(SAVED, ACCESS, '跨章', scope='四月').value
    assert review_access(SAVED, ACCESS, '跨章', scope='三月').value
