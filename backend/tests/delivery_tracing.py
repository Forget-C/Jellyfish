"""独立验收方案向画布交付，回环实收与 OTLP 分开核对。"""
from contextlib import closing
import json
import sqlite3
from threading import Event
from uuid import uuid4

from tests.agent_validation.test_admission import execute
from tests.agent_validation.test_plan_handoff import prepare_handoff
from tests.agent_validation.test_shooting_factory import Replies, data, observe
from tests.output_tracing import receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, RESULT, TEXT, workload

ROUTE = '/api/v1/studio/chapters/{chapter_id}/shooting-plans/{plan_id}/'


def test_delivery(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    replies = Replies()
    with workload(replies, api_env=endpoint, provider_handler=observe) as (client, database, receipts, launch):
        worker = launch()
        path, save, key, _, plan, *_ = prepare_handoff(client, worker)
        assert replies.paths == ['/v1/chat/completions'] and len(receipts) == 1
        body = dict(request_id=str(uuid4()), revision=plan['revision'], scene_id='mill', shot_id=key,
                    edit_token=save['edit_token'], basis_version=save['basis_version'], position_ids=[])
        client.params = {'project_id': 'project'}
        # 丢弃首次响应，先按原操作号取回，再模拟重复提交和同号异参。
        client.post(path + '/first-delivery', json=body).raise_for_status()
        first = data(client.get(path + '/delivery-receipts/' + body['request_id']))
        assert data(client.post(path + '/first-delivery', json=body)) == first
        assert client.post(path + '/first-delivery', json=dict(body, position_ids=['p0'])).status_code == 409
        paired = data(client.get(path))
        assert paired['first_delivery'] == first
        canvas = '/api/v1/studio/generation-canvases/' + first['canvas_id']
        before = data(client.get(canvas))
        assert before['revision'] == first['canvas_revision']
        extra = dict(body, request_id=str(uuid4()), position_ids=['p0'])
        lookup = path + '/delivery-receipts/' + extra['request_id']
        with closing(sqlite3.connect(database)) as db:
            db.execute("""CREATE TRIGGER deny_receipt BEFORE INSERT ON plan_delivery_receipts
                          BEGIN SELECT RAISE(ABORT, 'private-delivery-failure'); END""")
            assert client.post(path + '/add-shots', json=extra).status_code == 500
            assert data(client.get(lookup)) is None
            assert data(client.get(path)) == paired
            assert data(client.get(canvas)) == before
            db.execute('DROP TRIGGER deny_receipt')
        added = data(client.post(path + '/add-shots', json=extra))
        assert added['added'][0]['position_ids'] == ['p0']
        assert data(client.get(lookup)) == added
        assert data(client.get(path))['additions'] == [added]
        assert data(client.get(canvas))['revision'] == added['canvas_revision'] > first['canvas_revision']

        # 沿联合选角的配套声画更新入口，保存后按增量操作号重查。
        shot = dict(plan['shots'][0], intent='听见门外求援', beats=[dict(kind='sound', start=0, seconds=5)])
        edited = data(client.put(path, json=dict(save, revision=plan['revision'], edit_shot=shot)))
        change = dict(edit_token=save['edit_token'], basis_version=save['basis_version'],
                      revision=edited['revision'], request_id=str(uuid4()), canvas_revision=added['canvas_revision'],
                      selected={first['card_id']: ['intent', 'continuity']})
        arrived, release = Event(), Event()

        def pending(request):
            assert TEXT in json.dumps(request, ensure_ascii=False)
            arrived.set()
            assert release.wait(15)
            return json.dumps(RESULT)

        replies.queue.append((pending, 'stop'))
        task = client.post('/api/v1/text/simplification/tasks', json=dict(request_id=str(uuid4()), script_text=TEXT))
        try:
            assert arrived.wait(10)
            assert replies.paths == ['/v1/chat/completions'] * 2
            updated = data(client.post(path + '/apply-design', json=change))
        finally:
            release.set()
        assert execute(client, worker, task)['status'] == 'succeeded'
        assert updated['applied'] == change['selected']
        assert data(client.get(path + '/increment-receipts/' + change['request_id'])) == updated
        assert data(client.post(path + '/apply-design', json=change)) == updated
        assert data(client.get(canvas))['revision'] == updated['canvas_revision'] > added['canvas_revision']
        assert data(client.get(path))['first_delivery'] == first
    assert replies.paths == ['/v1/chat/completions'] * 2 and len(receipts) == 2
    spans = [s for b in batches for r in b.resource_spans for scope in r.scope_spans for s in scope.spans]

    def results(name, request):
        rows = [{a.key: getattr(a.value, a.value.WhichOneof('value')) for a in span.attributes}
                for span in spans if span.name == name]
        outcome = 'receipt.found' if name.startswith('GET') else 'receipt.reused'
        return {(row['http.response.status_code'], row.get(outcome))
                for row in rows if row.get('request.id') == request['request_id']}

    assert results('POST ' + ROUTE + 'first-delivery', body) == {(200, False), (200, True), (409, None)}
    assert results('GET ' + ROUTE + 'delivery-receipts/{request_id}', body) == {(200, True)}
    assert results('POST ' + ROUTE + 'add-shots', extra) == {(500, None), (200, False)}
    assert results('GET ' + ROUTE + 'delivery-receipts/{request_id}', extra) == {(200, False), (200, True)}
    assert results('POST ' + ROUTE + 'apply-design', change) == {(200, False), (200, True)}
    assert results('GET ' + ROUTE + 'increment-receipts/{request_id}', change) == {(200, True)}
    for batch in batches:
        payload = batch.SerializeToString()
        assert b'private-delivery-failure' not in payload and save['edit_token'].encode() not in payload
    assert any(a.key == 'delivery.positions' and a.value.int_value == 1
               for span in spans if span.name == 'POST ' + ROUTE + 'add-shots' for a in span.attributes)
