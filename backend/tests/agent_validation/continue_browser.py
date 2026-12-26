"""章节编辑器从上一份分类回执明确继续。"""
import json
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .controlled import provider
from .test_continue_classification import classify


if __name__ == '__main__':
    with workload(iter([(classify, 'stop')] * 2), provider_handler=provider) as (client, database, calls, launch):
        launch()
        subprocess.run(['node', 'tests/continueClassification.mjs', str(client.base_url).rstrip('/'),
                        str(database.parent / 'vite')], cwd=BACKEND.parent / 'front', check=True)
        assert len(calls) == 2
        assert '雨停了' not in json.dumps(calls[-1]['request'], ensure_ascii=False)
