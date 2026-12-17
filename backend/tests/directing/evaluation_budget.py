"""仅供隔离测试的 HTTPX 合成提供方入口，永不转发到网络。"""

from contextlib import closing, contextmanager
import json
import sqlite3

import httpx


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

    def _reserve(self, stage, inputs, outputs):
        with self._transaction() as db:
            if db.execute('SELECT 1 FROM stop').fetchone():
                raise RuntimeError('已停发')
            row = db.execute('INSERT INTO calls VALUES (?,?,?,1)', (stage, inputs, outputs)).lastrowid
            at_limit = False
            for scope, limits in ((stage, LIMITS[stage]), (None, TOTAL)):
                remaining = [b - a for a, b in zip(_usage(db, scope), limits)]
                at_limit |= 0 in remaining
                if min(remaining) < 0:
                    db.execute('DELETE FROM calls WHERE rowid=?', (row,))
                    db.execute("INSERT INTO stop VALUES ('额度不足')")
                    break
            else:
                if at_limit:
                    db.execute("INSERT INTO stop VALUES ('触及额度')")
                return row
        raise RuntimeError('额度不足')

    def stop(self, reason):
        with self._transaction() as db:
            db.execute('INSERT INTO stop VALUES (?)', (reason,))

    def transport(self, stage, provider):
        """合成端约定计量完整 UTF-8 JSON 每字节至多一个 Token，无服务端包装。

        其他端点没有该上界，拒绝发送。MockTransport 不做重试。
        """
        def intercept(request):
            try:
                body = json.loads(request.content)
                fields = [body[key] for key in ('max_completion_tokens', 'max_tokens') if key in body]
                if (stage not in LIMITS or request.url != 'https://story.test/v1/chat/completions'
                        or request.method != 'POST' or 'content-encoding' in request.headers
                        or len(fields) != 1 or type(fields[0]) is not int or not 1 <= fields[0] <= 32768
                        or 'max_output_tokens' in body or body.get('n', 1) != 1):
                    raise ValueError
                outputs = fields[0]
            except (TypeError, ValueError, AttributeError) as error:
                self.stop('请求上界未知')
                raise RuntimeError('请求上界未知') from error
            row = self._reserve(stage, len(request.content), outputs)
            try:
                response = provider(request)
                try:
                    if response.status_code != 200:
                        raise ValueError
                    usage = response.json()['usage']
                    used_in, used_out = usage['prompt_tokens'], usage['completion_tokens']
                    total = used_in + used_out
                    if (type(used_in) is not int or not 0 < used_in <= len(request.content)
                            or type(used_out) is not int or not 0 <= used_out <= outputs
                            or usage.get('total_tokens', total) != total):
                        raise ValueError
                except (KeyError, TypeError, ValueError) as error:
                    raise RuntimeError('无法核对回执') from error
                with self._transaction() as db:
                    db.execute('UPDATE calls SET input=?, output=?, pending=0 WHERE rowid=?',
                               (used_in, used_out, row))
                return response
            except BaseException:
                self.stop('未知回执')
                raise

        return httpx.MockTransport(intercept)
