"""受理后变更模型设置，核对分镜、卡片和外貌文字的实际外发。"""
from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
from .test_admission import MODEL, PROVIDER, execute
from .test_shooting_card_baseline import SOURCE, card_provider, data
from .test_storyboard_wait import workbench_run


def change(client, mode):
    if mode == 'tools':
        data(client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))))
    elif mode == 'default':
        data(client.post('/api/v1/llm/models', json=dict(id='other', name='other', category='text',
                                                      provider_id='provider')))
        data(client.put('/api/v1/llm/model-settings', json=dict(default_text_model_id='other')))
    elif mode == 'rotation':
        data(client.patch(PROVIDER, json=dict(api_key='rotated')))
    elif mode == 'service':
        data(client.patch(PROVIDER, json=dict(base_url=data(client.get(PROVIDER))['base_url'] + '/other')))
    elif mode == 'model':
        data(client.patch(MODEL, json=dict(name='other')))


@pytest.mark.parametrize('mode', ['tools', 'default', 'rotation', 'service', 'model'])
@pytest.mark.parametrize('entry', ['text', 'storyboard'])
def test_shooting_model(mode, entry):
    assert not (BACKEND / '.env').exists()
    rotated = []

    def capture(receipts, case):
        answer = json.dumps(dict(intent='answer', reply='站位冲突。'))
        handler = (provider(receipts, iter([('黑色短发', 'stop')])) if entry == 'text' else
                   card_provider(receipts, False, gate=None, continuation=[(answer, 'stop')]))

        class Receiver(handler):
            def do_POST(self):
                rotated.append(self.headers.get('Authorization') == 'Bearer rotated')
                super().do_POST()
        return Receiver

    with workload(False, provider_handler=capture) as (client, database, receipts, launch):
        endpoint = data(client.get(PROVIDER))['base_url']

        def frozen(task_id):
            with closing(sqlite3.connect(database)) as db:
                snapshot, result = db.execute('SELECT input_snapshot, result FROM tasks WHERE id=?', (task_id,)).fetchone()
            snapshot = json.loads(snapshot)
            basis = snapshot['execution_config' if entry == 'text' else 'model_execution_basis']
            assert (basis['provider_id'], basis['model_name'], basis['base_url']) == ('provider', 'gpt-4o', endpoint)
            return json.loads(result) if result else None

        if entry == 'text':
            accepted = client.post('/api/v1/studio/generation-tasks/library/appearance-assistance',
                                   json=dict(action='optimize', text='短发'))
            change(client, mode)
            result = execute(client, launch(), accepted)
            task = result['task_id']
            frozen(task)
            blocked = mode in ('service', 'model')
            assert result['status'] == ('failed' if blocked else 'succeeded'), result
            assert len(receipts) == int(not blocked)
        else:
            data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
            task, read, path = workbench_run(client)
            change(client, mode)
            worker = launch()
            wait_for(worker, lambda: read()[0] in ('failed', 'succeeded') or read()[1].get('pending_question'))
            saved = frozen(task)
            if mode in ('tools', 'service', 'model'):
                assert read()[0] == 'failed' and not receipts
                return
            methods = {item['id']: item['version'] for item in saved['skills']}
            assert set(methods) == {'script-planning', 'shot-staging', 'storyboard-creation', 'video-generation'}
            for name, version in methods.items():
                source = (BACKEND / 'app/assistant_skills' / name / 'SKILL.md').read_text(encoding='utf-8')
                assert f'version: {version}' in source.splitlines()
            assert len(receipts) == 4
        assert all(item['request']['model'] == 'gpt-4o' for item in receipts)
        assert rotated == [mode == 'rotation'] * len(receipts)
        if entry == 'storyboard':
            question = read()[1]['pending_question']
            command = dict(feedback_id=str(uuid4()), action='opinion', opinion='为什么要拆镜',
                           question_id=question['id'], draft_revision=question['draft_revision'])
            original = data(client.get(PROVIDER))['base_url']
            for denied in ('model', 'service'):
                change(client, denied)
                assert client.post(path, json=command).status_code == 409
                assert len(receipts) == 4
                data(client.patch(MODEL, json=dict(name='gpt-4o')))
                data(client.patch(PROVIDER, json=dict(base_url=original)))
            if mode == 'rotation':
                data(client.post('/api/v1/llm/providers', json=dict(id='other', name='other', provider_key='openai',
                                                                   api_key='synthetic', base_url=original)))
                data(client.patch(MODEL, json=dict(provider_id='other')))
                assert client.post(path, json=command).status_code == 409 and len(receipts) == 4
                data(client.patch(MODEL, json=dict(provider_id='provider')))
                change(client, 'tools')
            answer = data(client.post(path, json=command))
            assert data(client.post(path, json=command)) == answer
            assert read()[1]['pending_question'] == question
            assert len(receipts) == 5 and rotated[-1] == (mode == 'rotation')
            assert receipts[-1]['request']['model'] == 'gpt-4o'
            result = data(client.get('/api/v1/film/tasks/' + task + '/result'))
            assert result['usage']['plan']['requests'] == 5

        if receipts:
            with closing(sqlite3.connect(database)) as db:
                state = json.loads(db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task,)).fetchone()[0])
            if entry == 'text':
                records = list(state['requests'].values())
            else:
                direct = state['confirmation_feedback'][command['feedback_id']]
                records = [*state['calls'].values(), *direct['requests'].values()]
            for item, record in zip(receipts, records, strict=True):
                body = item['request']
                payload = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode()
                assert record['digest'] == sha256(payload).hexdigest()
                assert record['input'] == len(payload)
                assert record['output'] == body['max_tokens']
