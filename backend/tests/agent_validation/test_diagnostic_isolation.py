"""A-05 通过公开操作和回环实收区分诊断、文字及媒体。"""
import json
from threading import Event
from time import monotonic, sleep

from .controlled import BACKEND, provider, wait_for, workload
from .test_admission import MODEL, PROVIDER, execute


def test_connection_test_has_total_deadline():
    assert not (BACKEND / '.env').exists()

    def slow(receipts, answers):
        class Listener(provider(receipts, answers)):
            def do_POST(self):
                receipts.append(self.path)
                self.rfile.read(int(self.headers['Content-Length']))
                self.send_response(200)
                self.end_headers()
                # 每次读取间隔均未超限，但完整响应超过 45 秒。
                for _ in range(5):
                    self.wfile.write(b' ')
                    sleep(10)
                self.wfile.write(b'{"choices":[{"message":{"content":"OK"}}]}')

        return Listener

    with workload(None, provider_handler=slow) as (client, _, receipts, _):
        start = monotonic()
        result = client.post(PROVIDER + '/test-call', json=dict(category='text', model='gpt-4o'), timeout=55)
        assert result.raise_for_status().json()['data']['outcome'] == 'unknown'
        assert 44 < monotonic() - start < 50
        assert receipts == ['/v1/chat/completions']


def test_capability_reads_and_explicit_probe():
    assert not (BACKEND / '.env').exists()
    call = dict(id='check', type='function', function=dict(name='verify_capability', arguments='{}'))

    def echo(request):
        return request['messages'][-1]['content']

    answers = iter([([call], 'tool_calls'), (echo, 'stop'), ('', 503)])
    with workload(answers, provider_handler=provider) as (client, _, receipts, _):
        history = MODEL + '/capability-verifications'
        assert client.get(history).raise_for_status().json()['data'] == []
        assert client.get(MODEL).raise_for_status().json()['data']['effective_capabilities']
        for path, body in [
            (PROVIDER + '/test-call', dict(category='text', model='gpt-4o', prompt='生成本章分镜')),
            (history, dict(capability='tool_calling', messages=[dict(role='user', content='分析章节')])),
        ]:
            assert client.post(path, json=body).status_code == 422
        assert client.get(history).raise_for_status().json()['data'] == []
        assert not receipts
        checked = client.post(history, json=dict(capability='tool_calling')).raise_for_status().json()['data']
        assert checked['outcome'] == 'passed', checked
        assert client.get(history).raise_for_status().json()['data'] == [checked]
        assert len(receipts) == 2
        assert receipts[1]['request']['messages'][-1]['tool_call_id'] == 'check'
        failed = client.post(PROVIDER + '/test-call', json=dict(category='text', model='gpt-4o'))
        assert failed.raise_for_status().json()['data']['outcome'] == 'remote_error'
        assert len(receipts) == 3
        assert receipts[0]['request']['tools'][0]['function']['name'] == 'verify_capability'
        assert receipts[2]['request']['messages'] == [dict(role='user', content='回复 OK')]


def test_cancel_optimization_during_candidate_poll():
    assert not (BACKEND / '.env').exists()
    traffic = []
    poll = '/v1/media/ent/v2/tasks/original/creations'
    submit = '/v1/media/ent/v2/reference2image'
    text = '/v1/chat/completions'
    cancelled = Event()
    selected = '黑色短发，左眉有疤。'

    def observe(receipts, answers):
        class Listener(provider(receipts, answers)):
            def parse_request(self):
                parsed = super().parse_request()
                if parsed:
                    traffic.append((self.command, self.path))
                return parsed

            def do_POST(self):
                if self.path != submit:
                    return super().do_POST()
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                assert selected in body['prompt'] and body['model'] == 'viduq2'
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"task_id":"original"}')

            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"state":"failed"}' if cancelled.is_set() else b'{"state":"running"}')

        return Listener

    def late(_request):
        cancelled.wait(20)
        return '迟到的文字'

    answers = iter([(selected, 'stop'), (late, 'stop')])
    with workload(answers, provider_handler=observe) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def post(path, **body):
            response = client.post(path, json=body)
            assert response.is_success, response.text
            return response.json()['data']

        api = '/api/v1/llm'
        generation = '/api/v1/studio/generation-tasks/projects/project'
        optimize = generation + '/appearance-assistance'
        tasks = '/api/v1/film/tasks/'
        post(api + '/providers', id='media', name='media', provider_key='vidu', api_key='synthetic',
             base_url=get(PROVIDER)['base_url'] + '/media')
        post(api + '/models', id='image', provider_id='media', category='image', name='viduq2')
        post(api + '/models', id='video', provider_id='media', category='video', name='viduq2-pro')
        client.put(api + '/model-settings', json=dict(default_text_model_id='model',
                   default_image_model_id='image')).raise_for_status()
        get('/api/v1/studio/generation-canvases/models/video/capability?video_planning=true')
        assert not traffic
        worker = launch()
        advice = execute(client, worker, client.post(optimize, json=dict(action='optimize', text='黑短发，左眉疤')))
        assert advice['result']['text'] == selected and not advice['outputs']
        original = tasks + advice['task_id'] + '/result'
        assert get(original)['result'] == advice['result']
        assert traffic == [('POST', text)]

        actors = '/api/v1/studio/entities/actor'
        post(actors, id='adopted', name='演员', project_id='project', hair=advice['result']['text'])
        assert get(actors + '/adopted')['hair'] == selected
        assert traffic == [('POST', text)]
        batch = post(generation + '/appearance-candidates', appearance=get(actors + '/adopted')['hair'])
        media = tasks + batch['task_id']
        wait_for(worker, lambda: ('GET', poll) in traffic)
        try:
            retry = tasks + post(optimize, action='optimize', text='另一个要求')['task_id']
            wait_for(worker, lambda: len(receipts) == 2)
            post(retry + '/cancel')
            assert not get(media + '/status')['cancel_requested']
            before = len(traffic)
        finally:
            cancelled.set()
        wait_for(worker, lambda: get(retry + '/status')['status'] == 'cancelled')
        wait_for(worker, lambda: get(media + '/status')['status'] == 'failed')
        result = get(media + '/result')
        assert result['usage'] is None and not result['cancel_requested']
        assert get(original)['usage']['stages']['text_chat']['requests'] == 1
        assert get(actors + '/adopted')['hair'] == selected
        assert ('GET', poll) in traffic[before:]
    assert [item for item in traffic if item != ('GET', poll)] == [('POST', text), ('POST', submit), ('POST', text)]
