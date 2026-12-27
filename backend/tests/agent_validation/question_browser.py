"""真实章节页待答、关闭及在其他入口处理后重开。"""
import json
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .handover import candidate, inputs


def run(mode):
    def call(name, **args):
        return [dict(type='function', id=name, function=dict(name=name, arguments=json.dumps(args)))], 'tool_calls'

    rounds = [call('submit_events', request='events', body=candidate()),
              call('ask_creator', excerpt='林渡', question='此处指谁？', dependency='participant'),
              ('{"done":true}', 'stop')]
    options = {}
    if mode == 'extend':
        options['tighten'] = '{"task":{"requests":1},"operation":{"requests":1}}'
        rounds = [call('search_source', query='工程师'), (json.dumps(candidate()), 'stop')]
    with workload(iter(rounds), worker_env=options, provider_handler=provider) as (client, database, receipts, launch):
        before = client.get(CHAPTER).raise_for_status().json()['data']
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                        expected_basis_version=before['basis_version'])).raise_for_status()
        identities = [dict(row, source='manual', mentioned_only=False) for row in inputs(True).identities]
        identities[0].update(start=11, end=14)
        launch()
        subprocess.run(['node', 'tests/question.mjs', str(client.base_url).rstrip('/'),
                        str(database.parent / 'vite'), mode, json.dumps(identities)], cwd=BACKEND.parent / 'front', check=True)
        assert len(receipts) == (3 if mode == 'answer' else 2)
        if mode == 'extend':
            assert '工程师' in receipts[-1]['request']['messages'][-1]['content']
        if mode == 'answer':
            reply = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert reply['action'] == 'answer' and reply['answer'] == '林渡本人'
        print(mode, '实收', len(receipts))


if __name__ == '__main__':
    run('resolved')
    run('answer')
    run('extend')
