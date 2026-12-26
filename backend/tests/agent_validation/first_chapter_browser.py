"""从章节页面经真实受理、隔离 Worker、回环提供方到正式保存。"""
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .handover import passage


def run(*, mysql=False):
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

    handler = provider
    if mysql:
        from .test_mysql_budget import measured
        handler = measured
    with TemporaryDirectory() as root, workload(
        iter([(hold, "stop"), (classify, "stop")]), provider_handler=handler, mysql=mysql
    ) as (client, _, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        before = read(CHAPTER)
        arrived = Path(root) / "arrived"
        release = Path(root) / "release"
        launch()
        subprocess.run(["node", "tests/firstChapter.mjs", str(client.base_url).rstrip("/"),
                        str(Path(root) / "vite"), before["basis_version"], str(arrived), str(release), "lost-save" if mysql else "normal"], cwd=BACKEND.parent / "front", check=True)
        call, _ = calls
        payload = json.loads(call["request"]["messages"][-1]["content"])
        assert payload["raw_text"] == text and not payload.get("identities") and not payload.get("classifications")
        print("实收", len(calls), payload, "重读", read(CHAPTER)["understanding"], flush=True)


if __name__ == "__main__":
    run(mysql=sys.argv[1:] == ["--mysql"])
