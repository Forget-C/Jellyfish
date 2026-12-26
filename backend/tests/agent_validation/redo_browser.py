"""章节页核对独立分类和未知外发的两次独立授权。"""
import json
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider


def run():
    def classify(request):
        text = json.loads(request['messages'][-1]['content'])['raw_text']
        assert text == '雨停了。'
        return json.dumps(dict(classifications=[dict(start=0, excerpt=text, category='背景设定')]))

    with workload(iter([('', 'unknown'), (classify, 'stop')]), provider_handler=provider) as (client, db, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text='雨停了。', expected_basis_version=read()['basis_version'])).raise_for_status()
        launch()
        subprocess.run(['node', 'tests/redoChapter.mjs', str(client.base_url).rstrip('/'), str(db.parent / 'vite')],
                       cwd=BACKEND.parent / 'front', check=True)
        assert len(calls) == 2 and read()['source_classifications'][0]['category'] == '背景设定'


if __name__ == '__main__':
    run()
