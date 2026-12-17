"""隔离评估账本。实际发送由调用者提供，测试不携带凭据。"""

from contextlib import closing, contextmanager
import fcntl
import json
import sqlite3

import httpx
from httpx_sse import EventSource


# 79 票高峰全未命中，次数、输入、输出、微元。
LIMITS = {
    '80-1': (14, 220000, 70000, 1000000),
    '80-2': (14, 220000, 70000, 1000000),
    '80-3': (14, 220000, 70000, 1000000),
    '81': (16, 250000, 64000, 1012000),
    '82': (55, 900000, 230000, 3640000),
    '83': (6, 120000, 48000, 624000),
    '84': (80, 1800000, 500000, 7600000),
}
TOTAL = (199, 3730000, 1052000, 15876000)


def _usage(db, stage=None):
    calls, inputs, outputs = db.execute(
        """SELECT count(*), coalesce(sum(input),0), coalesce(sum(output),0)
           FROM calls WHERE ? IS NULL OR stage=?""", (stage, stage)).fetchone()
    return calls, inputs, outputs, 2 * inputs + 8 * outputs


def _receipt(response, streaming):
    """合成端缓冲完整 SSE，最后一帧用量后须有唯一结束标志。"""
    if not streaming:
        return response.json()['usage']
    events = list(EventSource(response).iter_sse())
    if len(events) < 2 or events[-1].data != '[DONE]' or any(event.event != 'message' for event in events):
        raise ValueError
    chunks = [event.json() for event in events[:-1]]
    if any('error' in chunk for chunk in chunks) or any(
            chunk.get('usage') is not None for chunk in chunks[:-1]):
        raise ValueError
    return chunks[-1]['usage']


class EvaluationBudget:
    """同一轮所有进程使用同一个 SQLite 文件，账本不保存请求正文。"""

    def __init__(self, path):
        self.path = path
        with self._transaction() as db:
            db.execute('CREATE TABLE IF NOT EXISTS stop (reason TEXT)')
            db.execute('''CREATE TABLE IF NOT EXISTS calls
                (stage TEXT, input INTEGER, output INTEGER, pending INTEGER)''')

    @contextmanager
    def _transaction(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            yield db

    def snapshot(self):
        with self._transaction() as db:
            return {'total': _usage(db), 'stopped': bool(db.execute('SELECT 1 FROM stop').fetchone()),
                    'pending': db.execute('SELECT coalesce(sum(pending),0) FROM calls').fetchone()[0]}

    def _lease(self, row):
        # 每次在途请求独占一份本地锁，异常退出由操作系统释放。
        lease = open(f'{self.path}.{row}.lock', 'a')
        try:
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BaseException:
            lease.close()
            raise
        return lease

    def _reserve(self, stage, inputs, outputs, guarded=False):
        with self._transaction() as db:
            if db.execute('SELECT 1 FROM stop').fetchone():
                raise RuntimeError('已停发')
            for (pending,) in db.execute('SELECT rowid FROM calls WHERE pending=1'):
                try:
                    self._lease(pending).close()
                except BlockingIOError:
                    continue
                db.execute("INSERT INTO stop VALUES ('遗留在途请求')")
                return None
            row = db.execute('INSERT INTO calls VALUES (?,?,?,1)', (stage, inputs, outputs)).lastrowid
            at_limit = False
            for scope, limits in ((stage, LIMITS[stage]), (None, TOTAL)):
                remaining = [b - a for a, b in zip(_usage(db, scope), limits)]
                at_limit |= 0 in remaining
                if min(remaining) < 0 or guarded and (remaining[1] < 2048 or remaining[2] < 512):
                    db.execute('DELETE FROM calls WHERE rowid=?', (row,))
                    db.execute("INSERT INTO stop VALUES ('额度不足')")
                    break
            else:
                if at_limit:
                    db.execute("INSERT INTO stop VALUES ('触及额度')")
                return row, self._lease(row)
        raise RuntimeError('额度不足')

    def stop(self, reason):
        with self._transaction() as db:
            db.execute('INSERT INTO stop VALUES (?)', (reason,))

    def transport(self, stage, provider):
        """合成端约定计量完整 UTF-8 JSON 每字节至多一个 Token，无服务端包装。

        其他端点没有该上界，拒绝发送。MockTransport 不做重试。
        """
        return self._transport(stage, provider, False)

    def meter(self, stage, provider):
        """最终序列化请求经本地测试端点交给独立评估进程提供的发送函数。"""
        return self._transport(stage, provider, True)

    def _transport(self, stage, provider, guarded):
        def intercept(request):
            try:
                body = json.loads(request.content)
                fields = [body[key] for key in ('max_completion_tokens', 'max_tokens') if key in body]
                if (stage not in LIMITS or request.url != 'https://story.test/v1/chat/completions'
                        or request.method != 'POST' or 'content-encoding' in request.headers
                        or len(fields) != 1 or type(fields[0]) is not int or not 1 <= fields[0] <= 32768
                        or 'max_output_tokens' in body
                        or type(body.get('n', 1)) is not int or body.get('n', 1) != 1
                        or type(body.get('stream', False)) is not bool
                        or (body.get('stream') and body.get('stream_options', {}).get('include_usage') is not True)):
                    raise ValueError
                inputs = len(request.content)
                if guarded:
                    if (body.get('model') != 'deepseek-flash' or body.get('temperature') != 0.2
                            or body.get('thinking') != {'type': 'disabled'} or 'max_tokens' not in body
                            or not isinstance(body.get('messages'), list) or not body['messages']):
                        raise ValueError
                    inputs += 4096 + 512 * len(body['messages'])
                outputs = fields[0]
            except (TypeError, ValueError, AttributeError) as error:
                self.stop('请求上界未知')
                raise RuntimeError('请求上界未知') from error
            reservation = self._reserve(stage, inputs, outputs, guarded)
            if reservation is None:
                raise RuntimeError('遗留在途请求，已停发')
            row, lease = reservation
            try:
                response = provider(request)
                try:
                    if response.status_code != 200:
                        raise ValueError
                    usage = _receipt(response, body.get('stream'))
                    used_in, used_out = usage['prompt_tokens'], usage['completion_tokens']
                    total = used_in + used_out
                    if guarded or body.get('stream') or 'prompt_cache_hit_tokens' in usage or 'prompt_cache_miss_tokens' in usage:
                        hit, miss = usage['prompt_cache_hit_tokens'], usage['prompt_cache_miss_tokens']
                        if (type(hit) is not int or type(miss) is not int or min(hit, miss) < 0
                                or hit + miss != used_in or usage['total_tokens'] != total):
                            raise ValueError
                    if (type(used_in) is not int or not 0 < used_in <= inputs
                            or type(used_out) is not int or not 0 <= used_out <= outputs
                            or usage.get('total_tokens', total) != total):
                        raise ValueError
                except (KeyError, AttributeError, TypeError, ValueError, httpx.HTTPError) as error:
                    raise RuntimeError('无法核对回执') from error
                with self._transaction() as db:
                    db.execute('UPDATE calls SET input=?, output=?, pending=0 WHERE rowid=?',
                               (used_in, used_out, row))
                return response
            except BaseException:
                self.stop('未知回执')
                raise
            finally:
                lease.close()

        return httpx.MockTransport(intercept)

    @contextmanager
    def offline_httpx(self, stage, provider):
        """独立测试进程内将 HTTPX 默认同步和异步网络传输统一替换，保留 ASGI。"""
        from unittest.mock import patch
        transport = self.transport(stage, provider)
        with (patch.object(httpx.HTTPTransport, 'handle_request', transport.handle_request),
              patch.object(httpx.AsyncHTTPTransport, 'handle_async_request', transport.handle_async_request)):
            yield
