"""从 backend 运行 python -m tests.task_operations.replay all 或指定组、节点。"""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest

from tests.task_operations.evidence import reasons

Record = tuple[str, int, int]


def complete(plan: list[Record], actual: list[Record]) -> bool:
    """每次选择都要有独立的实际断言与拒绝证据。"""
    return bool(plan) and plan == actual and all(a + r > 0 for _, a, r in actual)


class Replay:
    """按选择重排收集项。同一项重复选择时每轮独立计数。

    call 正常返回才追加实际记录。结束时若有跳过、缺项或有序证据不符，
    将原本成功的会话改判失败，保留已有的非零退出码。
    """

    def __init__(self, choices: list[str]):
        self.choices = choices
        self.skipped = False
        self.plan: list[Record] = []
        self.actual: list[Record] = []
        self.assertions = 0

    def pytest_collection_modifyitems(self, items):
        available = {identity(item): item for item in items}
        samples = []
        for line in Path(__file__).with_name("samples.txt").read_text().splitlines():
            assertions, refusals, name = line.split(" ", 2)
            samples.append((name, int(assertions), int(refusals)))
        if sorted(available) != sorted(name for name, _, _ in samples):
            raise pytest.UsageError("收集与 samples.txt 不一致，请复核样本身份和证据")
        for choice in self.choices:
            matches = [
                record for record in samples
                if choice in ("all", record[0], record[0].split("::")[0])
            ]
            if not matches:
                raise pytest.UsageError(f"未知样本 {choice}")
            self.plan.extend(matches)
        items[:] = [available[name] for name, _, _ in self.plan]

    @pytest.hookimpl(wrapper=True)
    def pytest_runtest_call(self, item):
        name = identity(item)
        print(f"\nSAMPLE {name}")
        self.assertions = 0
        observed: list[str] = []
        token = reasons.set(observed)
        try:
            yield
            self.actual.append((name, self.assertions, len(observed)))
        finally:
            reasons.reset(token)

    def pytest_assertion_pass(self, item, lineno, orig, expl):
        if reasons.get() is None:
            return
        self.assertions += 1
        print(f"L{lineno} 预期 {orig} | 实际 {expl}")

    def pytest_runtest_logreport(self, report):
        if report.skipped or hasattr(report, "wasxfail"):
            self.skipped = True

    def pytest_sessionfinish(self, session, exitstatus):
        if exitstatus == 0 and (self.skipped or not complete(self.plan, self.actual)):
            for expected, actual in zip(self.plan, self.actual):
                if expected != actual:
                    print("预期与实际", expected, actual)
            print("样本未完整执行或证据不符，验收失败")
            session.exitstatus = pytest.ExitCode.TESTS_FAILED


def identity(item):
    return item.nodeid.split("test_", 1)[1].replace(".py::", "::", 1)


def main(choices):
    if not choices:
        print("请指定样本、组或 all")
        return pytest.ExitCode.USAGE_ERROR
    # 普通 pytest 可能已缓存未启用 assertion_pass 的改写结果。
    with TemporaryDirectory() as cache:
        sys.pycache_prefix = cache
        return pytest.main([
            "--noconftest", "-qs", "-o", "verbosity_assertions=2",
            "-o", "enable_assertion_pass_hook=true", "tests/task_operations",
        ], plugins=[Replay(choices)])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
