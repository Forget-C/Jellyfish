"""公开模型设置只能收紧四项编辑的实际输出，回执与业务边界保持不变。"""
import pytest

from . import editor_metering, simplification_dispatch


@pytest.mark.parametrize("output_cap", [None, 512])
@pytest.mark.parametrize("operation", [editor_metering.run, simplification_dispatch.run],
                         ids=["idea-check-repair", "simplification"])
def test_editor_output_cap(operation, output_cap):
    operation(output_cap=output_cap)


def test_cancel_before_editor_claim():
    """用真实检查回执授权修复，领取前逐项取消，查回时不重新入队。"""
    import json
    from tests.simplification_baseline import stop, workload
    from .chapter_consistency import ISSUE, SOURCE
    from .controlled import CHAPTER, provider
    from .test_admission import execute

    report = dict(checked_lines=[1, 2], issues=[ISSUE], has_issues=True)
    with workload(iter([(json.dumps(report), "stop")]), provider_handler=provider) as (client, _, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        def submit(path, data):
            return client.post(f"/api/v1/text/{path}/tasks", json=data).raise_for_status()

        source = dict(chapter_id="chapter", script_text=SOURCE)
        before = read(CHAPTER), read(CHAPTER + "/history")
        worker = launch()
        checked = execute(client, worker, submit("consistency-check", dict(source, request_id="prepare")))
        stop(worker)
        basis = checked["result"]
        selected = dict(basis, issues=[dict(basis["issues"][0], resolution="repair")])
        for path, body in [
            ("idea", dict(project_id="project", draft_id="draft", idea="夜航", draft="旧稿")),
            ("optimization", dict(source, consistency=selected, check_task_id=checked["task_id"])),
            ("consistency-check", source),
            ("simplification", source),
        ]:
            payload = dict(body, request_id="cancel-" + path)
            task = submit(path, payload).json()["data"]["task_id"]
            endpoint = "/api/v1/film/tasks/" + task
            assert client.post(endpoint + "/cancel", json={}).raise_for_status().json()["data"]["effective_immediately"]
            assert submit(path, payload).json()["data"]["task_id"] == task
            result = read(endpoint + "/result")
            print(path, task, result["status"], len(calls))
            assert result["status"] == "cancelled" and not result["result"] and not result["usage"]
            assert len(calls) == 1
            assert before == (read(CHAPTER), read(CHAPTER + "/history"))


def test_editor_restart_keeps_settled_replies():
    """三种单答复均在结算提交后退出，下一进程从回执复核，不再向模型索取结果。"""
    import json
    from tests.simplification_baseline import stop, workload
    from .chapter_consistency import ISSUE, SOURCE
    from .controlled import provider
    from .test_admission import execute

    report = dict(checked_lines=[1, 2], issues=[ISSUE], has_issues=True)
    replies = [dict(candidate="夜色。"), report,
               dict(optimized_script_text="  🌙灯亮。\n灯灭。 ", change_summary="第二处")]
    with workload(iter((json.dumps(answer), "stop") for answer in replies), provider_handler=provider) as (client, _, calls, launch):
        def recover(path, body):
            count = len(calls)
            url = f"/api/v1/text/{path}/tasks"
            payload = dict(body, request_id=f"recover-{path}")
            accepted = client.post(url, json=payload).raise_for_status()
            assert launch(interrupt="editor-received").wait(timeout=45) == 81
            worker = launch()
            task = execute(client, worker, accepted)
            stop(worker)
            assert task["status"] == "succeeded", task
            assert task["usage"]["stages"][task["operation_key"]]["requests"] == 1
            assert client.post(url, json=payload).json()["data"]["task_id"] == task["task_id"]
            assert len(calls) == count + 1
            return task

        idea = recover("idea", dict(project_id="project", draft_id="draft", idea="夜航", draft="旧稿"))
        assert idea["result"]["candidate"] == "夜色。"
        source = dict(chapter_id="chapter", script_text=SOURCE)
        checked = recover("consistency-check", source)
        basis = checked["result"]
        selected = dict(basis, issues=[dict(basis["issues"][0], resolution="repair")])
        fixed = recover("optimization", dict(source, consistency=selected, check_task_id=checked["task_id"]))
        assert fixed["result"]["optimized_script_text"] == replies[2]["optimized_script_text"]
