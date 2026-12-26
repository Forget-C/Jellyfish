"""用 S02a 公开路径核对同一请求的实报、估算和保留占用。"""

import json

from tests.agent_validation.simplification_dispatch import run
from tests.simplification_baseline import RECEIPTS, RESULT, USAGE


def check(case, actual_input=None, actual_output=None, *, cached=None, cost=None, pending=False):
    def verify(final, stage, payload):
        call, = final["calls"].values()
        usage = call["usage"]
        assert usage["input"] == actual_input and usage["output"] == actual_output
        assert usage["cached"] == stage["cached_tokens"] == cached
        assert usage["cost_micros"] == cost
        assert stage["requests"] == 1
        assert stage["unavailable"] == int(actual_input is None or actual_output is None)
        assert stage["input_tokens"] == (actual_input or 0)
        assert stage["output_tokens"] == (actual_output or 0)
        expected_input = len(payload) if actual_input is None else None
        expected_output = len(json.dumps(RESULT).encode()) if actual_output is None and not pending else None
        assert usage["estimated_input"] == expected_input
        assert usage["estimated_output"] == expected_output
        assert stage["estimated_input"] == (expected_input or 0)
        assert stage["estimated_output"] == (expected_output or 0)
        assert usage["source"] == ("utf8_bytes" if expected_input or expected_output else None)
        charges = {"requests": 1, "input": expected_input or actual_input}
        if not pending:
            charges["output"] = expected_output or actual_output
        assert call["settled"] == charges
        request, = final["requests"].values()
        assert request["input"] == len(payload)
        assert call["reserved"] == ({"output": request["output"]} if pending else {})
        for layer in final["layers"].values():
            assert layer["settled"] == charges
            assert {k: v for k, v in layer["reserved"].items() if v} == call["reserved"]

    run(mode=case, receipt=case, verify=verify)


if __name__ == "__main__":
    RECEIPTS.update({
        "cost": {**USAGE, "prompt_tokens_details": {"cached_tokens": 40}, "cost_micros": 17},
        "partial": {"completion_tokens": 21},
        "both_zero": {"prompt_tokens": 0, "completion_tokens": 0},
    })
    check("cost", 120, 30, cached=40, cost=17)
    check("zero", 0, cached=0)
    check("both_zero", 0, 0)
    check("partial", actual_output=21)
    check("missing")
    RECEIPTS["reasoning"] = {
        "prompt_tokens": 80, "completion_tokens_details": {"reasoning_tokens": 9},
        "cost_micros": -1, "prompt_tokens_details": {"cached_tokens": 81},
    }
    check("reasoning", 80, pending=True)
