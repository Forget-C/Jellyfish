"""正式章分析遇限流，用户按原输入关联重试后保存。"""
import json
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .handover import passage


def run():
    text = "雨停了。"

    def answer(request):
        assert text in json.dumps(request, ensure_ascii=False)
        return json.dumps(dict(classifications=[passage(text, "雨停了")]))

    replies = [(None, 429), (answer, "stop")]
    with workload(iter(replies), provider_handler=provider) as (client, database, calls, launch):
        version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
        body = dict(raw_text=text, expected_basis_version=version)
        before = client.patch(CHAPTER, json=body).raise_for_status().json()["data"]
        launch()
        subprocess.run(["node", "tests/firstChapter.mjs", str(client.base_url).rstrip("/"),
                        str(database.parent / "vite"), before["basis_version"], "retry"],
                       cwd=BACKEND.parent / "front", check=True)
        assert [row["http"] for row in calls] == [429, 200]
        for row in calls:
            assert "核对降雨" in json.dumps(row["request"], ensure_ascii=False)


if __name__ == "__main__":
    run()
