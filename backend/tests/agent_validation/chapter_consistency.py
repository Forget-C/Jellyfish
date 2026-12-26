"""ED-03 浏览器核对原报告、用量与正式章。"""
from functools import partial
import json
import subprocess

from tests.simplification_baseline import BACKEND, USAGE, workload
from .controlled import CHAPTER, provider

SOURCE = "  🌙灯亮。\n灯亮。 "
ISSUE = dict(issue_type="fact", classification="contradiction", excerpt="灯亮。",
             description="第二次亮灯前没有熄灯", suggestion="核对第二次亮灯",
             evidence=[dict(chunk_id="source", start_char=7)])


def run():
    if (BACKEND / ".env").exists():
        raise RuntimeError("需要无 .env 的隔离工作树")
    clear = dict(has_issues=False, issues=[], checked_lines=[1, 2])
    cases = {
        SOURCE: (dict(has_issues=True, issues=[ISSUE], checked_lines=[1, 2]), "stop"),
        "部分。\n未查。": (dict(clear, checked_lines=[1]), "stop"),
        "缺答。\n空。": ({}, "stop"),
        "截断。\n空。": (clear, "length"),
        "无效。\n空。": (dict(clear, has_issues=True), "stop"),
        "失败。\n空。": ({}, "error"),
        "雨停。\n天晴。": (clear, "stop"),
    }

    def reply(source, body):
        def respond(request):
            assert request["messages"][-1]["content"].startswith(f"## 原文剧本\n{source}\n\n## 补充解释")
            return json.dumps(body)
        return respond

    replies = ((reply(source, body), finish) for source, (body, finish) in cases.items())
    with workload(replies, provider_handler=partial(provider, usage=USAGE)) as (client, _, receipts, launch):
        chapter = client.get(CHAPTER).raise_for_status().json()["data"]
        client.patch(CHAPTER, json=dict(expected_basis_version=chapter["basis_version"], raw_text=SOURCE)).raise_for_status()
        launch()
        subprocess.run(["node", "tests/chapterSimplificationLive.mjs", str(client.base_url), "consistency"],
                       cwd=BACKEND.parent / "front", check=True, timeout=160)
        assert [row["http"] for row in receipts] == [200, 200, 200, 200, 200, 400, 200]


if __name__ == "__main__":
    run()
