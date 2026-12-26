"""按实收时点核对精简的二次外发许可及结算。"""

from hashlib import sha256
import json
import sys

from tests.agent_validation.simplification_dispatch import run
from tests.simplification_baseline import RESULT


def check(receipt):
    def verify(requests, arrivals, state, result):
        assert len(requests) == len(arrivals) == len(state["calls"]) == 2
        assert result["status"] == "succeeded" and result["result"] == RESULT
        assert result["usage"]["stages"]["script_simplify"]["requests"] == 2
        ids = []
        for body, arrival in zip(requests, arrivals, strict=True):
            call, = [row for row in arrival["calls"].values() if row["status"] == "reserved"]
            key = call["ref"]["call_id"]
            assert key not in ids and call["reserved"]["requests"] == 1
            ids.append(key)
            payload = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
            assert state["requests"][key]["digest"] == sha256(payload).hexdigest()
            assert state["calls"][key]["settled"]["requests"] == 1
        first, second = ids
        assert state["requests"][second]["retry_of"] == first
        for layer in state["layers"].values():
            assert layer["settled"]["requests"] == 2
            assert not layer["settled"].get("corrections")
        assert requests[0]["response_format"]
        if receipt == "unavailable":
            assert requests[0] == requests[1]
            assert state["calls"][first]["status"] == "failed"
            assert state["requests"][second]["reason"] == "technical_retry"
            return
        assert "response_format" not in requests[1]
        assert state["requests"][second]["reason"] == "plain_fallback"

    if receipt in ("cancel_retry", "revoke_retry"):
        def interrupted(state, result, _):
            assert state["layers"]["task"]["settled"]["requests"] == 1
            assert result["status"] == ("cancelled" if receipt == "cancel_retry" else "failed")
            if receipt == "revoke_retry":
                assert result["error_code"] == "task_model_unavailable", result
        run(receipt, receipt="unavailable" if receipt == "cancel_retry" else "invalid_structure",
            failure=interrupted)
    elif receipt in ("broken_json", "no_summary"):
        def denied(state, result, _):
            request, = state["requests"].values()
            expected = "structure" if receipt == "broken_json" else "semantic"
            assert request["validation"] == expected + "_correction_denied"
            assert result["status"] == "failed" and not result["result"]
            assert state["layers"]["task"]["settled"]["requests"] == 1
        run(receipt, receipt=receipt, failure=denied)
    elif receipt == "fenced":
        def normalized(state, stage, _):
            request, = state["requests"].values()
            assert request["validation"] == "lossless_normalization" and stage["requests"] == 1
        run(receipt, receipt=receipt, verify=normalized)
    else:
        run(receipt, receipt=receipt, paired=verify)


if __name__ == "__main__":
    for case in sys.argv[1:] or ["invalid_structure", "unavailable", "fenced", "broken_json", "no_summary",
                              "cancel_retry", "revoke_retry"]:
        check(case)
