"""复验接入前第 01 票的单次错误候选，区分任务成功和整体目标。"""

from .controlled import analyze
from .handover import inputs
from .structure import endpoint


def test_unresolved_target_is_not_adopted():
    with analyze(inputs(True), endpoint('target'), merge_owner=True) as run:
        assert len(run.requests) == 1
        assert run.result['status'] == 'succeeded'
        result = run.result['result']
        assert result['applied']
        assert not result['goal']['complete']
        assert result['pending_relations'] == [[1, 0, 0]]
        events = run.after['understanding']['events']
        assert events == result['events']
        assert len(events[1]['relations']) == 2
        assert '物品乙' not in str(events)
        for field in ('manual_decisions', 'source_identities', 'source_explanations', 'raw_text'):
            assert run.before[field] == run.after[field]
