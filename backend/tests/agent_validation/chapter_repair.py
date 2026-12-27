"""ED-04：重复句的第二次出现是唯一授权目标。"""
from functools import partial
import json
import sqlite3
import subprocess

from tests.simplification_baseline import BACKEND, USAGE, workload
from .chapter_consistency import ISSUE, SOURCE
from .controlled import CHAPTER, provider


def run():
    if (BACKEND / ".env").exists():
        raise RuntimeError("需要无 .env 的隔离工作树")
    other = dict(ISSUE, description="第一次亮灯", evidence=[dict(chunk_id="source", start_char=3)])
    check = dict(checked_lines=[1, 2], issues=[ISSUE, other], has_issues=True)
    replies = iter((json.dumps(body), "stop") for body in [
        check,
        dict(optimized_script_text="  🌙灯灭。\n灯灭。 ", change_summary="两处"),
        dict(optimized_script_text="  🌙灯亮。\n灯灭。 ", change_summary="第二处"),
    ])
    with workload(replies, provider_handler=partial(provider, usage=USAGE)) as (client, database, receipts, launch):
        chapter = client.get(CHAPTER).raise_for_status().json()["data"]
        client.patch(CHAPTER, json=dict(expected_basis_version=chapter["basis_version"], raw_text=SOURCE)).raise_for_status()
        launch()
        subprocess.run(["node", "tests/chapterSimplificationLive.mjs", str(client.base_url), "repair"],
                       cwd=BACKEND.parent / "front", check=True, timeout=120)
        assert [row["http"] for row in receipts] == [200, 200, 200]
        with sqlite3.connect(database) as db:
            for kind, progress in db.execute("SELECT kind, execution_progress FROM tasks"):
                assert progress and len(json.loads(progress)["calls"]) == 1, (kind, progress)
        for row in receipts[1:]:
            content = row["request"]["messages"][-1]["content"]
            assert f"## 原文剧本\n{SOURCE}\n\n" in content
            issue, = json.loads(content.splitlines()[1])["issues"]
            assert issue["resolution"] == "repair" and issue["description"] == ISSUE["description"]
            assert issue["evidence"] == [dict(chunk_id="source", start_char=7, end_char=10, quote="灯亮。")]


if __name__ == "__main__":
    run()
