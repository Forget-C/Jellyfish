"""L-04 在实收端分段等待浏览器断开、补读和换窗。"""
from http.server import BaseHTTPRequestHandler
import json
import subprocess
from time import monotonic, sleep

from tests.simplification_baseline import BACKEND, workload
from .lab_compaction import profile
from .controlled import provider


def run(mode):
    def wait(index):
        deadline = monotonic() + 25
        while not (database.parent / str(index)).exists():
            assert monotonic() < deadline
            sleep(.03)

    def complete(_request):
        wait(0)
        return '阵转晴'

    def handler(requests, case):
        if mode == 'complete':
            return provider(requests, case)

        class Rain(BaseHTTPRequestHandler):
            def do_POST(self):
                requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(200)
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                for index, text in enumerate(['阵', '转', '小雨' * 11000 + '晴']):
                    wait(index)
                    reason = 'stop' if index == 2 else None
                    chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                    self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                    self.wfile.flush()
                self.wfile.write(b'data: [DONE]\n\n')
        return Rain

    with workload(iter([(complete, 'stop')]), provider_handler=handler) as (client, database, calls, _):
        if mode == 'complete':
            profile(database)
        subprocess.run(['node', 'tests/labReconnect.mjs', str(client.base_url).rstrip('/'),
                        str(database.parent), mode], cwd=BACKEND.parent / 'front', check=True)
        request, = calls
        assert bool(request.get('stream')) == (mode != 'complete')


if __name__ == '__main__':
    for entry in ('text', 'chat', 'complete'):
        run(entry)
