"""在独立浏览器上下文验证首次分析期间的工作稿保护。"""
import json
import subprocess
from time import sleep

from tests.simplification_baseline import BACKEND, workload
from .controlled import provider
from .handover import passage


def answer(request):
    text = json.loads(request["messages"][-1]["content"])["raw_text"]
    assert text == "雨停了。"
    sleep(2)
    return json.dumps(dict(classifications=[passage(text, "雨停了")]))


def run():
    with workload(iter([(answer, "stop")] * 6), provider_handler=provider) as (client, database, calls, launch):
        launch()
        subprocess.run(["node", "tests/firstDraft.mjs", str(client.base_url).rstrip("/"),
                        str(database.parent / "vite")], cwd=BACKEND.parent / "front", check=True)
        assert len(calls) == 6


if __name__ == "__main__":
    run()
