"""精简仅余一次额度时，各类不完整答复不得交付。"""

from tests.agent_validation.simplification_dispatch import run


def check(receipt, code):
    def verify(final, result, original):
        call, = final["calls"].values()
        assert call["ref"] == original["ref"] and call["settled"]["requests"] == 1
        assert result["status"] == "failed" and result["error_code"] == code, result
        assert result["stage"] == "finished" and final.get("outcome") != "goal_met"
        assert not result["result"] and "请" in result["error"]
        assert result["usage"]["stages"]["script_simplify"]["requests"] == 1

    run("last", receipt=receipt, failure=verify)


if __name__ == "__main__":
    import unittest

    class Results(unittest.TestCase):
        def test_rejections(self):
            for receipt, code in (
                ("no_summary", "missing_simplification_summary"),
                ("invalid_structure", "invalid_simplification"),
                ("length", "response_truncated"),
                ("tool_calls", "unexpected_tool_request"),
                ("refusal", "provider_refused"),
                ("cancelled", "provider_cancelled"),
                ("limited", "provider_rate_limited"),
                ("unavailable", "provider_failed"),
                ("blank", "empty_simplification"),
            ):
                with self.subTest(receipt=receipt):
                    check(receipt, code)

        def test_valid_last(self):
            run("last")

    unittest.main()
