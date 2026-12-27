"""A-01 同名项目演员与入库副本各自提交、核对和重开。"""

from functools import partial
from itertools import repeat
import json

from tests.simplification_baseline import USAGE
from .controlled import BACKEND, provider, workload
from .test_admission import execute


def test_actor_copy_analysis():
    assert not (BACKEND / '.env').exists()
    actors = '/api/v1/studio/entities/actor'
    inputs = [('黑色短发', '项目候选'), ('灰色长发', '共享候选')]

    def reply(request):
        prompt = request['messages'][-1]['content']
        value, = [text for text, _ in inputs if text in prompt]
        suggestion = dict(field='hair', value=value, source='explicit', evidence=value)
        return json.dumps(dict(suggestions=[suggestion], issues=[]))

    with workload(repeat((reply, 'stop')), provider_handler=partial(provider, usage=USAGE)) as (
        client, _, receipts, launch,
    ):
        def get(url):
            return client.get(url).raise_for_status().json()['data']

        client.post(actors, json=dict(id='original', project_id='project', name='同名', hair='档案原值')).raise_for_status()
        original = actors + '/original'
        copy = client.post(original + '/publish-to-library', json=dict(
            expected_actor_fields=dict(hair='档案原值'))).raise_for_status().json()['data']
        paths = [original, actors + '/' + copy['id']]
        before = [get(path) for path in paths]
        assert [actor['name'] for actor in before] == ['同名', '同名']
        assert [actor['project_id'] for actor in before] == ['project', None]
        pending = []
        for path, (text, context) in zip(paths, inputs):
            body = dict(request_id='analysis', description=text, context=context)
            url = path + '/analysis/tasks'
            assert client.post(actors + '/missing/analysis/tasks', json=body).status_code == 404
            assert client.post(url, json=dict(body, description='  ')).status_code == 422
            accepted = client.post(url, json=body).raise_for_status()
            assert client.post(url, json=dict(body, context='其他')).status_code == 409
            assert client.post(url, json=dict(body, request_id='busy')).status_code == 409
            pending.append((accepted, url, body))

        worker = launch()
        for (accepted, url, body), actor in zip(pending, before):
            result = execute(client, worker, accepted)
            assert result['status'] == 'succeeded'
            assert result['metadata'] == dict(asset_type='actor', asset_id=actor['id'])
            assert result['result']['suggestions'][0]['value'] == body['description']
            assert result['outputs'] == []
            stage = result['usage']['stages']['script_character_portrait']
            assert (stage['requests'], stage['tools'], stage['input_tokens'], stage['output_tokens']) == (1, 0, 120, 30)
            replay = client.post(url, json=body).raise_for_status().json()['data']
            assert replay['reused'] and replay['task_id'] == result['task_id']

        assert [get(path) for path in paths] == before
        assert len(receipts) == 2
        for receipt in receipts:
            request = receipt['request']
            assert not request.get('tools')
            prompt = request['messages'][-1]['content']
            assert '档案原值' not in prompt
            assert [(text in prompt, context in prompt) for text, context in inputs].count((True, True)) == 1
            assert sum(context in prompt for _, context in inputs) == 1
