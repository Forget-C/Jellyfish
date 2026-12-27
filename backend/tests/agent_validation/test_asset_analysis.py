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


@pytest.mark.parametrize('project_id', ['project', None])
def test_stale_analysis_keeps_receipt(project_id):
    """档案在外发期间更改，原建议和用量可查，不能再按当前依据采用。"""
    assert not (BACKEND / '.env').exists()
    entities = '/api/v1/studio/entities/'
    fields = dict(actor='hair', scene='scene_type', prop='prop_type', costume='costume_type')

    def reply(request):
        kind, = [k for k in fields if '样本-' + k in request['messages'][-1]['content']]
        patch = dict(name='新名称')
        if kind == 'actor':
            patch['expected_settings'] = dict(name='原名')
        client.patch(entities + kind + '/' + kind, json=patch).raise_for_status()
        suggestion = dict(field=fields[kind], value='短发', source='explicit', evidence='短发')
        return json.dumps(dict(suggestions=[suggestion], issues=[]))

    with workload(repeat((reply, 'stop')), provider_handler=partial(provider, usage=USAGE)) as (
        client, _, receipts, launch,
    ):
        worker = launch()
        for kind in fields:
            base = entities + kind
            client.post(base, json=dict(id=kind, project_id=project_id, name='原名')).raise_for_status()
            path = base + '/' + kind
            url = path + '/analysis/tasks'
            body = dict(request_id='analysis', description='短发', context='样本-' + kind)
            result = execute(client, worker, client.post(url, json=body))
            assert result['status'] == 'succeeded', result['error']
            assert result['metadata']['asset_changed'] is True
            assert result['result']['suggestions'][0]['value'] == '短发'
            stage, = result['usage']['stages'].values()
            assert stage['requests'] == 1
            assert client.post(url, json=body).raise_for_status().json()['data']['reused']
            assert client.get(path).raise_for_status().json()['data']['name'] == '新名称'
        assert len(receipts) == 4


def test_invalid_asset_replies_stop_after_plain_fallback():
    """相同的不可解析回复最多回退一次，不能转为正式资料或媒体任务。"""
    assert not (BACKEND / '.env').exists()
    with workload(repeat(('格式错误', 'stop')), provider_handler=provider) as (client, _, receipts, launch):
        worker = launch()
        for kind in ('actor', 'scene', 'prop', 'costume'):
            base = '/api/v1/studio/entities/' + kind
            client.post(base, json=dict(id=kind, project_id='project', name='原名')).raise_for_status()
            path = base + '/' + kind
            before = client.get(path).raise_for_status().json()['data']
            body = dict(request_id='invalid-' + kind, description='合成描述-' + kind, context='核对上下文')
            offset = len(receipts)
            result = execute(client, worker, client.post(path + '/analysis/tasks', json=body))
            assert result['status'] == 'failed' and result['error'] and not result['result']
            assert not result['outputs']
            stage, = result['usage']['stages'].values()
            assert stage['requests'] == 2 and stage['tools'] == 0
            pair = [row['request'] for row in receipts[offset:]]
            assert [bool(request.get('response_format')) for request in pair] == [True, False]
            for request in pair:
                assert request['model'] == 'gpt-4o' and not request.get('tools')
                prompt = request['messages'][-1]['content']
                assert body['description'] in prompt and body['context'] in prompt
            assert client.get(path).raise_for_status().json()['data'] == before
