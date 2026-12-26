"""章节编辑器从上一份分类回执明确继续。"""
import json
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .controlled import provider
from .test_continue_classification import classify


if __name__ == '__main__':
    with workload(iter([(classify, 'stop')] * 3), provider_handler=provider) as (client, database, calls, launch):
        launch()
        subprocess.run(['node', 'tests/continueClassification.mjs', str(client.base_url).rstrip('/'),
                        str(database.parent / 'vite')], cwd=BACKEND.parent / 'front', check=True)
        assert len(calls) == 3
        inputs = [json.loads(call['request']['messages'][-1]['content']) for call in calls]
        print(inputs)
        assert [item.get('suggestion', '') for item in inputs] == ['', '', '核对起风处']
        assert inputs[2]['raw_text'] == '雨停了。\n起风了。'
        assert inputs[1]['raw_text'].strip() == '起风了。'
