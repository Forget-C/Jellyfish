"""Optional pytest measurements for the fixed pre-integration API samples."""
import json
import resource
from time import perf_counter

import httpx
import pytest
from sqlalchemy import event
from sqlalchemy.engine import Engine


@pytest.fixture(autouse=True)
def measure_public_sample(request, monkeypatch):
    start = None
    first = None
    writes = 0
    receipts = []
    snapshots = []
    submit = httpx.AsyncClient.request
    respond = httpx.Response.__init__

    def count_write(_connection, _cursor, statement, *_args):
        nonlocal writes
        if start is not None and statement.split()[0].upper() in ('INSERT', 'UPDATE', 'DELETE'):
            writes += 1

    def receive(response, *args, **kwargs):
        outbound = kwargs.get('request')
        if outbound and outbound.url.host in ('example.test', 'frozen.test') and outbound.url.path.endswith('/chat/completions'):
            payload = json.loads(outbound.content)
            tools = [message.get('tool_call_id') for message in payload['messages'] if message['role'] == 'tool']
            receipts.append((payload['model'], len(outbound.content), tools))
        respond(response, *args, **kwargs)

    async def observe(client, method, url, **kwargs):
        nonlocal start, first
        path = str(url).partition('?')[0]
        if start is None and method.upper() == 'POST' and path.endswith(('/turns', '/runs')):
            start = perf_counter()
        response = await submit(client, method, url, **kwargs)
        if start is not None and method.upper() == 'GET':
            if path.endswith('/snapshot') and response.is_success:
                snapshots.append(len(response.content))
            if path.endswith('/events') and first is None:
                for line in response.text.splitlines():
                    if line.startswith('data: ') and json.loads(line[6:])['type'] == 'message.updated':
                        first = round(perf_counter() - start, 3)
                        break
        return response

    monkeypatch.setattr(httpx.AsyncClient, 'request', observe)
    monkeypatch.setattr(httpx.Response, '__init__', receive)
    event.listen(Engine, 'before_cursor_execute', count_write)
    try:
        yield
    finally:
        event.remove(Engine, 'before_cursor_execute', count_write)
        elapsed = round(perf_counter() - start, 3) if start is not None else None
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        print('S02e6', request.node.name, receipts, snapshots, first, writes, elapsed, rss)
