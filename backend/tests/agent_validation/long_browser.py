"""新稿及正式章受理前核对分段，可返回编辑，不增加任务。"""
import json
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .handover import passage


def run(mode):
    parts = [c * 6000 + '。' for c in '甲乙丙丁']

    def respond(request):
        text = json.loads(request['messages'][-1]['content'])['raw_text']
        row = passage(text, text[0] + '进场')
        row['events'][0]['audience'] = text[0]
        return json.dumps(dict(classifications=[row]), ensure_ascii=False)

    with workload(iter([(respond, 'stop')] * 3), provider_handler=provider) as (client, database, receipts, launch):
        before = client.get(CHAPTER).raise_for_status().json()['data']
        if mode == 'formal':
            client.patch(CHAPTER, json=dict(raw_text=''.join(parts),
                                            expected_basis_version=before['basis_version'])).raise_for_status()
        launch()
        subprocess.run(['node', 'tests/longChapter.mjs', str(client.base_url).rstrip('/'),
                        str(database.parent / 'vite'), mode], cwd=BACKEND.parent / 'front', check=True)
        assert [json.loads(call['request']['messages'][-1]['content'])['raw_text'] for call in receipts] == parts[:3]
        assert not client.get(CHAPTER).raise_for_status().json()['data']['source_classifications']
        print(mode, '实收', len(receipts))


if __name__ == '__main__':
    run('draft')
    run('formal')
