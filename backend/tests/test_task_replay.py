"""只运行独立无模型验收入口，不加载真实服务。"""

import subprocess
import sys
from pathlib import Path


def replay(*nodes: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "tests.task_operations.replay", *nodes],
        cwd=Path(__file__).parents[1], capture_output=True, text=True, check=False,
    )


def test_replay_retains_each_selection_in_order():
    normal = "ordinary::test_plain_operation_returns_once[function]"
    denied = "ordinary::test_required_input_rejected_before_any_action"
    result = replay(normal, denied, normal)
    assert result.returncode == 0, result.stdout + result.stderr
    assert [line for line in result.stdout.splitlines() if line.startswith("SAMPLE ")] == [
        f"SAMPLE {node}" for node in (normal, denied, normal)
    ]
    assert result.stdout.count("TextInput(text='星光')") >= 2
    assert "invalid_input: missing" in result.stdout
    assert "actions == []" in result.stdout


def test_empty_unknown_or_incomplete_selection_cannot_pass():
    assert replay().returncode != 0
    assert replay("ordinary", "unknown").returncode != 0


def test_every_occurrence_needs_both_counts_and_complete_execution():
    from tests.task_operations.replay import complete

    plan = [("plain", 2, 0), ("deny", 1, 1), ("plain", 2, 0)]
    assert complete(plan, plan)
    assert not complete([], [])
    assert not complete(plan, plan[:-1])
    assert not complete(plan, [plan[0], ("deny", 0, 1), plan[2]])
    assert not complete(plan, [plan[0], ("deny", 1, 0), plan[2]])
