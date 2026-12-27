"""A-01 同名场景、道具、服装分别提交，按各自契约返回候选。"""

from functools import partial
from itertools import repeat
import json

import pytest

from tests.simplification_baseline import USAGE
from .controlled import BACKEND, provider, workload
from .test_admission import execute


@pytest.mark.parametrize('project_id', ['project', None])
def test_asset_analysis(project_id):
    assert not (BACKEND / '.env').exists()
    inputs = {'scene': ('木屋', '山间'), 'prop': ('怀表', '钟楼'), 'costume': ('长袍', '宫廷')}
    entities = '/api/v1/studio/entities/'

    def reply(request):
        prompt = request['messages'][-1]['content']
        kind, = [kind for kind, (text, _) in inputs.items() if text in prompt]
        value = inputs[kind][0]
        suggestion = dict(field=kind + '_type', value=value, source='explicit', evidence=value)
        return json.dumps(dict(suggestions=[suggestion], issues=[]))

    with workload(repeat((reply, 'stop')), provider_handler=partial(provider, usage=USAGE)) as (
        client, _, receipts, launch,
    ):
        def get(url):
            return client.get(url).raise_for_status().json()['data']

        pending = {}
        for kind, (text, context) in inputs.items():
            base = entities + kind
            client.post(base, json=dict(id=kind, project_id=project_id, name='同名', materials='档案原值')).raise_for_status()
            path = base + '/' + kind
            before = get(path)
            assert before['name'] == '同名' and before['project_id'] == project_id
            body = dict(request_id='analysis', description=text, context=context)
            url = path + '/analysis/tasks'
            accepted = client.post(url, json=body).raise_for_status()
            assert client.post(url, json=dict(body, context='其他')).status_code == 409
            assert client.post(url, json=dict(body, request_id='busy')).status_code == 409
            pending[kind] = (accepted, path, before, body)

        assert client.post(entities + 'scene/prop/analysis/tasks', json=body).status_code == 404
        worker = launch()
        for kind, (accepted, path, before, body) in pending.items():
            result = execute(client, worker, accepted)
            assert result['status'] == 'succeeded', result
            assert result['metadata'] == dict(asset_type=kind, asset_id=kind)
            text = body['description']
            assert result['result']['suggestions'] == [
                dict(field=kind + '_type', value=text, evidence=text, source='explicit')]
            assert result['outputs'] == []
            replay = client.post(path + '/analysis/tasks', json=body).raise_for_status().json()['data']
            assert replay['reused'] and replay['task_id'] == result['task_id']
            assert get(path) == before
            stage = result['usage']['stages'][f'script_{kind}_info']
            assert (stage['requests'], stage['tools'], stage['input_tokens'], stage['output_tokens']) == (1, 0, 120, 30)

        assert len(receipts) == 3
        for receipt in receipts:
            request = receipt['request']
            assert not request.get('tools')
            prompt = str(request['messages'])
            assert '档案原值' not in prompt
            pairs = [(text in prompt, context in prompt) for text, context in inputs.values()]
            assert pairs.count((True, True)) == 1 and pairs.count((False, False)) == 2


@pytest.mark.parametrize('kind, other', [('scene', 'prop'), ('prop', 'costume'), ('costume', 'scene')])
def test_asset_candidate_scope(kind, other):
    from app.core.contracts.asset_analysis import (
        SceneInfoAnalysisResult, PropInfoAnalysisResult, CostumeInfoAnalysisResult,
    )

    contract = {'scene': SceneInfoAnalysisResult, 'prop': PropInfoAnalysisResult, 'costume': CostumeInfoAnalysisResult}[kind]
    candidate = dict(field=other + '_type', value='同名', source='explicit', evidence='别处资料')
    with pytest.raises(ValueError, match='建议字段不存在'):
        contract(suggestions=[candidate])
    result = contract(suggestions=[dict(candidate, field=kind + '_type')])
    with pytest.raises(ValueError, match='建议证据不在输入原文中'):
        result.verify_evidence('同名')
