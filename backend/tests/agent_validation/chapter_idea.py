"""以真实草稿任务核对创意、当前稿与建议，浏览器控制回环提供方放行时机。"""
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic, sleep

from tests.simplification_baseline import BACKEND, workload
from .controlled import provider


def run():
    if (BACKEND / ".env").exists():
        raise RuntimeError("需要无 .env 的隔离工作树")
    with TemporaryDirectory() as folder:
        def reply(draft, suggestion, candidate, gate=None):
            def respond(request):
                received = json.loads(request["messages"][-1]["content"])
                assert received == dict(idea="夜航", draft=draft, suggestion=suggestion), received
                if gate:
                    (Path(folder) / f"{gate}.received").touch()
                    deadline = monotonic() + 30
                    while not (Path(folder) / gate).exists():
                        assert monotonic() < deadline, gate
                        sleep(.05)
                return json.dumps(dict(candidate=candidate))
            return respond, "stop" if candidate else 400

        replies = [
            reply("旧稿。", "写潮声", "潮水涌来。", "recover"),
            reply("改稿。", "写海风", None),
            reply("改稿。", "写海风", "海风起。"),
            reply("改稿。", "写灯", "灯亮了。"),
            reply("灯光亮起。", "", "迟到稿。", "late"),
        ]
        with workload(iter(replies), provider_handler=provider) as (client, _, receipts, launch):
            launch()
            subprocess.run(["node", "tests/chapterIdeaLive.mjs", str(client.base_url), folder],
                           cwd=BACKEND.parent / "front", check=True, timeout=120)
            assert [row["http"] for row in receipts] == [200, 400, 200, 200, 200]


if __name__ == "__main__":
    run()
