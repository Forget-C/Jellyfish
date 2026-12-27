"""用独立的供应商测试调用校准回环端，再记录分镜业务窗口。"""
from contextlib import contextmanager
import json

from .controlled import workload


@contextmanager
def storyboard_workload(case, *, provider_handler, **options):
    probes = []
    traffic = []
    calibrating = True

    def observe(receipts, answers):
        class Listener(provider_handler(receipts, answers)):
            def parse_request(self):
                parsed = super().parse_request()
                if parsed and not calibrating:
                    traffic.append((self.command, self.path))
                return parsed

            def do_POST(self):
                if not calibrating:
                    return super().do_POST()
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                probes.append((self.path, body['model']))
                response = dict(task_id='synthetic', choices=[dict(message=dict(content='OK'))],
                                data=[dict(url='http://127.0.0.1/synthetic.png')])
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps(response).encode())

        return Listener

    with workload(case, provider_handler=observe, **options) as sample:
        client, _, receipts, _ = sample
        providers = '/api/v1/llm/providers'
        endpoint = client.get(providers + '/provider').raise_for_status().json()['data']['base_url']
        client.post(providers, json=dict(id='video', name='video', provider_key='vidu',
                                         api_key='synthetic', base_url=endpoint + '/video')).raise_for_status()
        for provider, category, model in [('provider', 'text', 'gpt-4o'), ('provider', 'image', 'gpt-image-1'),
                                          ('video', 'video', 'viduq2')]:
            result = client.post(f'{providers}/{provider}/test-call', json=dict(category=category, model=model))
            assert result.is_success, result.text
            assert result.json()['data']['outcome'] == ('accepted' if category == 'video' else 'success'), result.text
        assert probes == [('/v1/chat/completions', 'gpt-4o'), ('/v1/images/generations', 'gpt-image-1'),
                          ('/v1/video/ent/v2/text2video', 'viduq2')]
        calibrating = False
        yield sample
    assert traffic == [('POST', '/v1/chat/completions')] * len(receipts)
