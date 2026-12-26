"""受控提供方断线和失败后的原任务查回。"""

from tests.agent_validation.simplification_dispatch import run


def check(mode, receipt, status, code):
    def verify(final, result, original):
        call, = final["calls"].values()
        assert call["ref"] == original["ref"] and call["status"] == status
        assert result["status"] == "failed" and result["error_code"] == code, result
        remaining = original["reserved"].copy()
        if status == "unknown":
            assert not call["settled"] and result["usage"] is None
        else:
            remaining.pop("requests")
            assert call["settled"] == {"requests": 1}
            stage = result["usage"]["stages"]["script_simplify"]
            assert stage["requests"] == stage["unavailable"] == 1
        assert call["reserved"] == remaining
        for layer in final["layers"].values():
            assert layer["settled"] == call["settled"]
            assert {k: v for k, v in layer["reserved"].items() if v} == remaining

    run(mode, receipt=receipt, failure=verify)


if __name__ == "__main__":
    check("disconnect", None, "unknown", "dispatch_unknown")
    check("partial", "truncated", "partial", "response_partial")
    check("rejected", "failure", "failed", "provider_failed")
    check("save_failure", "success", "sent", "response_not_saved")
