"""独立验收正式章分类的结构校验和采用，使用进程外回环 OTLP。"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import Thread
from uuid import uuid4

from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest  # pylint: disable=no-name-in-module
import pytest

from app.core.contracts.source_analysis import ClassificationReading
from tests.agent_validation.controlled import CHAPTER, provider
from tests.agent_validation.test_admission import execute
from tests.agent_validation.test_independent_readings import labels, raw
from tests.simplification_baseline import BACKEND, workload


@pytest.fixture
def receiver():
    batches = []

    class LocalReceiver(BaseHTTPRequestHandler):
        def do_POST(self):
            payload = self.rfile.read(int(self.headers['Content-Length']))
            batches.append(ExportTraceServiceRequest.FromString(payload))
            self.send_response(200)
            self.end_headers()

    with ThreadingHTTPServer(('127.0.0.1', 0), LocalReceiver) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield {'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT': f'http://127.0.0.1:{server.server_port}/v1/traces'}, batches
        finally:
            server.shutdown()
            thread.join()


def run(receiver, output, *, edit=False):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    def respond(_request):
        if edit:
            client.patch(CHAPTER, json=dict(raw_text='新稿。', expected_basis_version=read()['basis_version'])).raise_for_status()
        return output

    with workload(iter([(respond, 'stop')]), worker_env=endpoint, provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=read()['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='classification', basis_version=read()['basis_version']))
        task = execute(client, launch(), accepted)
        assert len(receipts) == 1
        receipt = receipts[0]
        assert json.loads(receipt['request']['messages'][-1]['content'])['raw_text'] == raw
        chapter = read()
    spans = [s for b in batches for r in b.resource_spans for scope in r.scope_spans for s in scope.spans]
    assert len({s.trace_id for s in spans if s.name in ('task.execute', 'model.invoke', 'POST', 'output.validate')}) == 1
    return task, chapter, spans


def attributes(spans, name):
    span, = [s for s in spans if s.name == name]
    return {item.key: getattr(item.value, item.value.WhichOneof('value')) for item in span.attributes}


def test_applied(receiver):
    output = json.dumps(labels)
    expected = ClassificationReading.model_validate_json(output).classifications[0]
    task, chapter, spans = run(receiver, output)
    assert task['status'] == 'succeeded' and task['result']['applied']
    item, = chapter['source_classifications']
    assert (item['excerpt'], item['category']) == (expected.excerpt, expected.category)
    assert attributes(spans, 'POST')['http.response.status_code'] == 200
    assert attributes(spans, 'model.invoke')['gen_ai.response.finish_reasons'].values[0].string_value == 'stop'
    assert attributes(spans, 'output.validate')['output.outcome'] == 'valid'
    assert attributes(spans, 'task.execute')['output.adoption'] == 'applied'


def test_rejected(receiver):
    from pydantic import ValidationError

    output = json.dumps(dict(classifications=[dict(excerpt=raw, category='private-marker')],
                             **{'private-marker': 'private-marker'}))
    with pytest.raises(ValidationError) as rejected:
        ClassificationReading.model_validate_json(output)
    first = rejected.value.errors()[0]
    assert first['loc'] == ('classifications', 0, 'category')
    task, chapter, spans = run(receiver, output)
    assert task['status'] == 'failed' and task['error_code'] == 'directing_output_invalid'
    assert not chapter['source_classifications']
    assert attributes(spans, 'POST')['http.response.status_code'] == 200
    assert attributes(spans, 'model.invoke')['gen_ai.response.finish_reasons'].values[0].string_value == 'stop'
    check = attributes(spans, 'output.validate')
    assert check['output.outcome'] == 'rejected'
    assert check['output.schema'] == 'ClassificationReading'
    assert check['output.reason'] == first['type']
    assert check['output.location'] == 'classifications.0.category'
    assert check['output.errors'] == rejected.value.error_count()
    assert 'output.adoption' not in attributes(spans, 'task.execute')
    assert all(b'private-marker' not in batch.SerializeToString() for batch in receiver[1])
    assert all(s.status.code != 2 for s in spans if s.name in ('task.execute', 'output.validate', 'model.invoke'))


def test_basis_changed(receiver):
    output = json.dumps(labels)
    ClassificationReading.model_validate_json(output)
    task, chapter, spans = run(receiver, output, edit=True)
    assert task['status'] == 'succeeded' and task['result']['applied'] is False
    assert '依据已变化' in task['result']['not_applied_reason']
    assert chapter['raw_text'] == '新稿。' and not chapter['source_classifications']
    assert attributes(spans, 'POST')['http.response.status_code'] == 200
    assert attributes(spans, 'output.validate')['output.outcome'] == 'valid'
    job = attributes(spans, 'task.execute')
    assert job['output.adoption'] == 'not_applied'
    assert job['output.adoption_reason'] == 'basis_changed'
