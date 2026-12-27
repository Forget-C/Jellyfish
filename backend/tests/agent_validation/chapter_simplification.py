"""正式章经公开操作形成历史和大纲，浏览器核实丢失的精简受理。"""
import argparse
import json
import subprocess
import time
from pathlib import Path
from tempfile import TemporaryDirectory

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


SOURCE = "阿旧出场。灯亮。"
RESULT = dict(simplified_script_text="阿旧来，灯亮。", simplification_summary="压缩出场动作。")


def run(drafts=False):
    if (BACKEND / ".env").exists():
        raise RuntimeError("需要无 .env 的隔离工作树")
    replies = []
    with TemporaryDirectory() as folder, workload(iter(replies), provider_handler=provider) as (client, _, receipts, launch):
        def read(path=CHAPTER):
            return client.get(path).raise_for_status().json()["data"]

        def save(**changes):
            client.patch(CHAPTER, json=dict(expected_basis_version=read()["basis_version"],
                                             **changes)).raise_for_status()

        save(raw_text=SOURCE)
        worker = launch()
        followup = {}

        def analyze(scope, **response):
            replies.append((json.dumps(response), "stop"))
            accepted = client.post(CHAPTER + "/analysis/tasks", json=dict(
                request_id=scope, scope=scope, basis_version=read()["basis_version"], **followup))
            task = execute(client, worker, accepted)
            assert task["status"] == "succeeded", task
            followup["followup"] = dict(task_id=task["task_id"], intent="reanalyze_with_new_budget")

        analyze("classification", classifications=[dict(excerpt=SOURCE, category="剧情正文")])
        analyze("identity_reading", identities=[dict(unit=1, name="阿旧", excerpt="阿旧", reason="直接出现",
                                                     attributes=dict(kind="person"))], comparisons=[])
        analyze("story_facts", events=[dict(start=5, excerpt="灯亮", action="灯亮", nature="实际发生",
                                             layer="现实", story_time="待定", audience="可见", participants=[])],
                no_additions=[dict(start=0, excerpt="阿旧出场。", reason="无新增")])
        analyze("outline", summary="灯亮了。", events=[1], assessments=[dict(start=0, impact="无新增", reason="仅介绍人物")])
        save()
        assert read()["summary_from_outline"] and read()["understanding"]["outline"]
        assert read(CHAPTER + "/history")
        count = len(receipts)
        if drafts:
            replies.append((json.dumps(dict(simplified_script_text="雨停。", simplification_summary="删除重复。")), "stop"))
            replies.append((json.dumps({**RESULT, "simplified_script_text": "  "}), "stop"))
            replies.append((json.dumps(RESULT), "length"))
            replies.append((json.dumps(dict(simplified_script_text="灯灭。", simplification_summary="突出熄灯。")), "stop"))

            def late(_request):
                deadline = time.monotonic() + 30
                while not (Path(folder) / "edited").exists():
                    assert time.monotonic() < deadline
                    time.sleep(.05)
                return json.dumps(dict(simplified_script_text="夜深。", simplification_summary="省略钟声。"))

            replies.append((late, "stop"))
            expected = ["雨停了。雨停了。", "空白样本。", "截断样本。", "灯灭了。灯灭了。", "钟响。夜深了。"]
        else:
            replies.append((json.dumps(RESULT), "stop"))
            expected = [SOURCE]
        subprocess.run(["node", "tests/chapterSimplificationLive.mjs", str(client.base_url),
                        "drafts" if drafts else "saved", folder],
                       cwd=BACKEND.parent / "front", check=True, timeout=160)
        for source, receipt in zip(expected, receipts[count:], strict=True):
            assert receipt["http"] == 200
            assert receipt["request"]["messages"][-1]["content"].strip() == f"## 原文剧本\n{source}\n\n## 输出"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--drafts", action="store_true")
    run(parser.parse_args().drafts)
