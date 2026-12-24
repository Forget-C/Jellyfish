"""按提供方实收逐次核对补查增量，不从位置推断语义。"""
from .test_story_new_evidence import paired, check_pair
from .test_story_staged import OWNER


def test_new_text_reaches_next_decision():
    with paired(OWNER, cap=4) as run:
        check_pair(run, OWNER, '工程师', 'owns')
        assert all('"reading"' not in request["messages"][0]["content"] for request in run.requests)
        assert run.result['result']['budget']['reading'] == [
            dict(origin='agent', request=3, status='完整', positions=[[59, 61]], new_text=[[52, 75]])]


def test_opposite_evidence_changes_adoption():
    from .test_story_staged import CARE

    with paired(CARE, cap=3) as run:
        check_pair(run, CARE, '林渡', 'keeps')
        assert run.result['result']['budget']['reading'] == [
            dict(origin='agent', request=3, status='完整', positions=[[59, 61]], new_text=[[52, 75]])]
