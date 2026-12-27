"""S02e.7 P-06。独立画布通过正式 Worker 发送单卡试拍，回环端与编辑窗口分别计数。"""
import asyncio
import base64
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from threading import Thread

import httpx
import pytest

from app.models.llm import Provider
from app.task_worker import TaskWorker
from tests.test_generation_canvas_images import accept, image_card, image_storage, result_png
from tests.test_generation_canvas_runs import runtime


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_independent_image_receipt(runtime, image_storage):
    receipts = []
    png = result_png(b'corridor')

    class ImageProvider(BaseHTTPRequestHandler):
        def do_POST(self):
            receipts.append((self.path, json.loads(self.rfile.read(int(self.headers['Content-Length'])))))
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({'data': [{'b64_json': base64.b64encode(png).decode()}]}).encode())

    with HTTPServer(('127.0.0.1', 0), ImageProvider) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            async with runtime.sessions.begin() as db:
                provider = await db.get(Provider, runtime.provider_id)
                provider.base_url = f'http://127.0.0.1:{server.server_port}/v1'
            await image_card(runtime, 1)
            accepted, _ = await accept(runtime)
            assert not receipts
            async with httpx.AsyncClient(trust_env=False) as client:
                worker = TaskWorker(runtime.sessions, client=client)
                try:
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                finally:
                    worker.text_pool.shutdown()
            state = (await runtime.client.get(runtime.url + '/runtime')).raise_for_status().json()['data']
            run, = state['runs']
            assert run['id'] == accepted['run_id']
            node, = run['nodes']
            assert node['status'] == 'succeeded' and node['current_output_updated']
            assert image_storage['generated/' + accepted['task_ids'][0] + '/0'][0] == png
            print(runtime.canvas_id, accepted['run_id'])
        finally:
            server.shutdown()
            thread.join()
    assert receipts == [('/v1/images/generations', dict(prompt='Frozen prompt', model='image-model',
                                                       size='1024x1024', n=1, response_format='url'))]
