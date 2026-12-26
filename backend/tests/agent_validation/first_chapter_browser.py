"""从章节页面经真实受理、隔离 Worker、回环提供方到正式保存。"""
import argparse
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .handover import passage


def run(*, mysql=False, cancel=False):
    text = "雨停了。"
    answer = dict(classifications=[passage(text, "雨停了")])
    def hold(_request):
        arrived.touch()
        deadline = monotonic() + 35
        while not release.exists():
            assert monotonic() < deadline
            sleep(0.05)
        return json.dumps(answer)

    def classify(request):
        assert 'content-classification@' in request['messages'][0]['content']
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == text
        return json.dumps(dict(classifications=[dict(start=0, excerpt=text, category='背景设定')]))

    def select(request):
        payload = json.loads(request["messages"][-1]["content"])
        assert payload["raw_text"] == "灯亮了。" and payload["segment_start"] == 10, payload
        return json.dumps(dict(classifications=[passage("灯亮了。", "亮灯")]))

    handler = provider
    if mysql:
        from .test_mysql_budget import measured
        handler = measured
    mode = "lost-save" if mysql else "cancel" if cancel else "selection"
    replies = [(hold, "stop"), (classify, "stop"), (select, "stop")]
    with TemporaryDirectory() as root, workload(
        iter(replies), provider_handler=handler, mysql=mysql
    ) as (client, _, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        before = read(CHAPTER)
        arrived = Path(root) / "arrived"
        release = Path(root) / "release"
        launch()
        subprocess.run(["node", "tests/firstChapter.mjs", str(client.base_url).rstrip("/"),
                        str(Path(root) / "vite"), before["basis_version"], str(arrived), str(release), mode],
                       cwd=BACKEND.parent / "front", check=True)
        assert len(calls) == {"lost-save": 2, "cancel": 1, "selection": 3}[mode]
        if cancel:
            assert read(CHAPTER) == before
        call = calls[0]
        payload = json.loads(call["request"]["messages"][-1]["content"])
        assert payload["raw_text"] == text and not payload.get("identities") and not payload.get("classifications")
        print("实收", len(calls), payload, "重读", read(CHAPTER)["understanding"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument("--mysql", action="store_true")
    mode_group.add_argument("--cancel", action="store_true")
    run(**vars(parser.parse_args()))
