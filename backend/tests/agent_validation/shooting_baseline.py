"""S02e.4 接入前测量。逐次启动隔离服务，只输出合成业务结果、实收摘要及开销。"""
from contextlib import closing, contextmanager
from hashlib import sha256
from http.server import BaseHTTPRequestHandler
from itertools import repeat
import json
import re
import sqlite3
import subprocess
from time import monotonic

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload

DIRECTING = '/api/v1/studio/projects/project/directing/chapters/chapter'
DRAFT = CHAPTER + '/storyboard-drafts/00000000-0000-4000-8000-000000000001/analysis?project_id=project'
SCENES = [dict(title='前厅', excerpt='前厅点灯。', purpose='室内开场'),
          dict(title='后院', excerpt='次日，后院下雨。', purpose='次日转场')]
SOURCE = ''.join(scene['excerpt'] for scene in SCENES)
TEXT = '黑色短发，左眉疤痕。'


def reply(request, case):
    """根据实收资料回答。遗漏样本只返回首场，收到局部补查时再返回该片段。"""
    messages = request['messages']
    user = messages[-1]['content']
    data = json.loads(user)
    if 'raw_text' in data:
        result = dict(classifications=[dict(excerpt=data['raw_text'], category='剧情正文')])
    elif case == 'draft-unlocatable':
        result = dict(scenes=[dict(title='错误', excerpt='海边落雪。', purpose='错误摘录')])
    elif case == 'check':
        result = dict(issues=[])
    elif data.get('script_text') == SCENES[1]['excerpt']:
        result = dict(scenes=SCENES[1:])
    else:
        result = dict(scenes=SCENES[:1] if case in ('draft-gap', 'bench-gap') else SCENES)
    return json.dumps(result, ensure_ascii=False)


def stream_provider(receipts, case, *, usage=None):
    """工作台和画布要求 Chat Completions 流，沿用 lab_stream 的单片 SSE 协议。"""
    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            size = int(self.headers['Content-Length'])
            request = json.loads(self.rfile.read(size))
            receipt = dict(request=request, size=size)
            receipts.append(receipt)
            if not request.get('stream'):
                self.send_error(400)
                return
            text = case(request) if callable(case) else reply(request, case)
            if text == 429:
                receipt.update(http=429)
                self.send_error(429)
                return
            if isinstance(text, list):
                delta = dict(tool_calls=[dict(item, index=i) for i, item in enumerate(text)])
                finish = 'tool_calls'
            else:
                delta, finish = dict(content=text), 'stop'
            chunk = dict(choices=[dict(index=0, delta=delta, finish_reason=finish)])
            if usage is not None:
                chunk["usage"] = usage[len(receipts) - 1]
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            self.wfile.write(f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n'.encode())
            receipt.update(http=200, response=text)

    return Provider


def classify(case):
    if case in ('actor', 'actor-fallback'):
        return 'actor'
    if case in ('library', 'projects/project', 'library/optimize', 'projects/project/optimize'):
        return 'appearance'
    if case in ('draft', 'draft-gap', 'draft-unlocatable'):
        return 'draft'
    if case in ('bench', 'bench-gap'):
        return 'bench'
    if case == 'check':
        return 'check'
    raise ValueError(f'未知回放样本 {case}')


def submit(client, get, case, kind):
    """按已分类样本准备合成资料并经公开 API 提交，不启动 Worker。

    准备耗时不计入等待。返回提交前单调时钟读数、任务号和重开路径。
    演员和外貌样本仅重读任务结果。
    """
    if kind == 'actor':
        actors = '/api/v1/studio/entities/actor'
        client.post(actors, json=dict(id='asset', project_id='project', name='人物')).raise_for_status()
        url = actors + '/asset/analysis/tasks'
        body = dict(request_id='asset', description=TEXT, context='当前资产')
    elif kind == 'appearance':
        scope = case.removesuffix('/optimize')
        url = f'/api/v1/studio/generation-tasks/{scope}/appearance-assistance'
        body = dict(action='extract' if scope == case else 'optimize', text=TEXT)
    else:
        client.patch(CHAPTER, json=dict(raw_text=SOURCE,
                     expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        if kind == 'draft':
            url = DRAFT
            body = dict(stage='division', revision=0, scenes=[], source_version=sha256(SOURCE.encode()).hexdigest())
        else:
            body = dict(request_id='baseline', source_version=get(DIRECTING)['source_version'])
            url = DIRECTING + '/division/tasks'
            if case == 'check':
                url = DIRECTING + '/shooting-checks/tasks'
                body.update(model_id='model', preparation=dict(notes=[
                    dict(id='lighting', text='保持前厅灯光', excerpt='前厅点灯')]))
    start = monotonic()
    response = client.post(url, json=body)
    if not response.is_success:
        print(response.status_code, response.text)
    task = response.raise_for_status().json()['data']['task_id']
    if kind == 'draft':
        read = DRAFT
    elif kind == 'bench':
        read = DIRECTING + '/division/analyses/' + task
    elif case == 'check':
        read = DIRECTING + '/shooting-checks/' + task
    else:
        read = '/api/v1/film/tasks/' + task + '/result'
    return start, task, read


def rss(pid):
    try:
        return int(subprocess.check_output(['ps', '-o', 'rss=', '-p', str(pid)]))
    except (OSError, ValueError, subprocess.CalledProcessError):
        return None


@contextmanager
def count_updates(database):
    """只补记临时库中已提交的任务更新次数和两列字节数，结果仍以公开接口为准。"""
    with closing(sqlite3.connect(database)) as db:
        db.executescript("""
            CREATE TABLE changes(task TEXT, progress INTEGER, interaction INTEGER);
            CREATE TRIGGER count_updates AFTER UPDATE ON tasks BEGIN
              INSERT INTO changes VALUES(new.id, length(cast(new.execution_progress AS blob)),
                                          length(cast(new.storyboard_interaction AS blob)));
            END;
        """)
        yield db


def update_metrics(db, task):
    return db.execute('SELECT count(*), max(progress), max(interaction) FROM changes WHERE task=?',
                      (task,)).fetchone()


def measure(case, tight=False):
    """在临时库、回环提供方与独立 API、Worker 下回放一次合成样本。

    tight 仅用于画布划分的两次请求上限。等待从提交前至终态重开后，含冷启与轮询。
    只统计任务更新，RSS 为重开后快照。返回任务回执、重开数据和按序实收记录。
    """
    kind = classify(case)
    if (BACKEND / '.env').exists():
        raise RuntimeError('需要无 backend/.env 的隔离工作树')
    handler = provider
    if kind == 'actor':
        suggestion = dict(field='hair', value='黑色短发', source='explicit', evidence='黑色短发')
        answer = json.dumps(dict(suggestions=[suggestion], issues=[]), ensure_ascii=False)
        answers = iter([('', 400), (answer, 'stop')]) if case == 'actor-fallback' else repeat((answer, 'stop'))
    elif kind == 'appearance':
        answer = '黑色短发，左眉有疤。' if case.endswith('/optimize') else TEXT
        answers = repeat((answer, 'stop'))
    else:
        handler, answers = stream_provider, case
    with workload(answers, provider_handler=handler) as (client, database, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        with count_updates(database) as db:
            start, task, read = submit(client, get, case, kind)
            worker = launch(interrupt='division-two' if tight else None)
            path = '/api/v1/film/tasks/' + task
            wait_for(worker, lambda: get(path + '/status')['status'] in {'succeeded', 'failed', 'cancelled'})
            result = get(path + '/result')
            opened = get(read)
            elapsed = monotonic() - start
            print(case, tight, task, round(elapsed, 3), rss(worker.pid), rss(launch.api_pid),
                  update_metrics(db, task), flush=True)
            print('receipt', result['status'], result.get('error'), result.get('result'), result.get('usage'))
            print('reopened', opened)
            for entry in receipts:
                request = entry['request']
                messages = request['messages']
                user = messages[-1]['content']
                print('received', entry.get('http'), len(json.dumps(request, ensure_ascii=False).encode()),
                      len(request.get('tools', [])), re.findall('模型请求 [0-9]+/[0-9]+', str(messages)),
                      user.count(SOURCE), user.count(TEXT), bool(request.get('response_format')),
                      json.loads(user).get('script_text') if handler == stream_provider else None)
            return result, opened, receipts
