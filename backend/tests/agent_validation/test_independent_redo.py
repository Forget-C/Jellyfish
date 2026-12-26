"""从首次分析切换分类时，只有明确重做才能获得新操作额度。"""
import json

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import passage
from .test_admission import execute


def test_switch_then_independent_redo():
    text = '雨停了。'

    def classify(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == text
        if 'content-classification@' in request['messages'][0]['content']:
            return json.dumps(dict(classifications=[dict(start=0, excerpt=text, category='背景设定')]))
        return json.dumps(dict(classifications=[passage(text, '雨停了')]))

    with workload(iter([(classify, 'stop')] * 3), provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read()['basis_version'])).raise_for_status()
        worker = launch()
        path = CHAPTER + '/analysis/tasks'
        first = execute(client, worker, client.post(path, json=dict(request_id='first')))
        assert first['result']['goal']['complete']
        change = dict(request_id='switch', scope='classification', basis_version=read()['basis_version'])
        switched = execute(client, worker, client.post(path, json=change))
        assert switched['status'] == 'succeeded', switched
        assert switched['result']['budget']['operation']['used']['requests'] == len(calls) == 2
        assert client.post(path, json=dict(change, request_id='fresh', basis_version=read()['basis_version'])).status_code == 409
        redo = dict(change, request_id='redo', basis_version=read()['basis_version'],
                    followup=dict(task_id=switched['task_id'], intent='reanalyze_with_new_budget'))
        new = execute(client, worker, client.post(path, json=redo))
        assert new['status'] == 'succeeded' and new['task_id'] != switched['task_id']
        assert new['result']['budget']['operation']['used']['requests'] == 1
        assert new['result']['goal']['target'] == [[0, 4]]
        assert execute(client, worker, client.post(path, json=redo)) == new
        assert execute(client, worker, client.post(path, json=change)) == switched
        assert read()['source_classifications'][0]['category'] == '背景设定'
        assert len(calls) == 3
        print(first['task_id'], switched['task_id'], new['task_id'])
