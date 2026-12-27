"""L-01 经真实实验室页面对照同名配置与回环实收。"""
from contextlib import closing
import json
import sqlite3
import subprocess

from tests.simplification_baseline import BACKEND, workload
from .lab_text_trial import _stream


def run():
    with workload(None, provider_handler=_stream) as (client, database, calls, _):
        with closing(sqlite3.connect(database)) as db:
            db.execute("""INSERT INTO models (id, name, category, provider_id, params, description, created_by)
                          VALUES ('second', 'gpt-4o', 'text', 'provider', ?, '', '')""",
                       (json.dumps({'temperature': 0.3, 'max_tokens': 128, 'use_responses_api': True}),))
            db.commit()
            subprocess.run(['node', 'tests/labSelection.mjs', str(client.base_url).rstrip('/'),
                            str(database.parent / 'vite')], cwd=BACKEND.parent / 'front', check=True)
            (first, trial), (second, alternate), (last, chat) = calls
            assert first == last == '/v1/chat/completions'
            assert second == '/v1/responses'
            assert trial['model'] == alternate['model'] == chat['model'] == 'gpt-4o'
            assert trial['messages'] == [{'role': 'user', 'content': '初次试模'}]
            assert alternate['input'] == [{'role': 'user', 'content': '再次试模'}]
            assert alternate['temperature'] == 0.3 and alternate['max_output_tokens'] == 128
            assert 'tools' not in trial and 'tools' not in alternate
            assert chat['tools'] and '天气如何' in str(chat['messages'])
            assert db.execute('SELECT count(*) FROM tasks').fetchone()[0] == 0


if __name__ == '__main__':
    run()
