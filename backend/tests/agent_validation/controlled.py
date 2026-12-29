"""每个合成章节使用独立的临时数据库、API、Worker 和回环提供方。"""
from contextlib import contextmanager
from dataclasses import dataclass
from functools import partial
from hashlib import sha256
from http.server import BaseHTTPRequestHandler
import json
import os
import signal
from threading import Event
from time import monotonic
from uuid import uuid4

from tests.simplification_baseline import BACKEND, wait_for, workload

def task_cap(value, resource='requests'):
    """保留原 API 作为默认对照，只有收紧组启动隔离受理进程。"""
    return {} if value is None else {'tighten': json.dumps({'task': {resource: value}})}


CHAPTER = '/api/v1/studio/chapters/chapter'


@dataclass
class Run:
    before: dict
    after: dict
    status: dict
    result: dict
    payload: dict
    content: str | None
    finish: str | None = None
    first_system: str = ""
    requests: tuple = ()


def provider(receipts, case, *, usage=None):
    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            receipt = {'request': request}
            receipts.append(receipt)
            content, delivery = next(case)
            if delivery == 'cut_body':
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', '1024')
                self.end_headers()
                self.wfile.write(b'{"choices":[{"message":{"content":"' + content.encode())
                self.close_connection = True
                return
            if delivery == 'unknown':
                self.close_connection = True
                return
            if callable(content):
                content = content(request)
            if delivery == 'chunks':
                self.send_response(200)
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                for delta, reason in content:
                    chunk = {'choices': [{'index': 0, 'delta': delta, 'finish_reason': reason}]}
                    self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                if content and content[-1][1]:
                    self.wfile.write(b'data: [DONE]\n\n')
                return
            message = dict(role="assistant", content=content)
            if delivery == 'tool_calls' or (delivery in ('length', 'refusal', 'content_filter') and isinstance(content, list)):
                # 分项取材时允许同一回复携带上一职责的阶段输出。
                draft, calls = content if isinstance(content, tuple) else (None, content)
                message = dict(role='assistant', content=draft, tool_calls=calls)
            response = dict(id='chatcmpl-synthetic', object='chat.completion', created=1700000000,
                            model='gpt-4o', choices=[dict(index=0, message=message, finish_reason=delivery)])
            if usage is not None:
                response['usage'] = usage
            if self.path.endswith('/responses'):
                output = [dict(type='function_call', call_id=tool['id'], **tool['function'])
                          for tool in message.get('tool_calls', [])]
                if message.get('content'):
                    output.append(dict(type='message', content=[dict(type='output_text', text=message['content'])]))
                response = dict(id='resp_synthetic', status='completed', output=output)
            if delivery == 'raw_json':
                response = content
            if delivery == 'image':
                response = {'data': [{'b64_json': content}]}
            if delivery == 'error' or isinstance(delivery, int):
                response = {'error': {'message': 'synthetic unavailable', 'type': 'invalid_request_error'}}
            body = json.dumps(response).encode()
            code = delivery if isinstance(delivery, int) else 400 if delivery == 'error' else 200
            self.send_response(code)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(body)
            receipt['http'] = code
            receipt['response'] = json.loads(body)

    return Provider


def require_evidence(task_id, status, result, after, receipts, expected, delivery):
    """仅将终态、章节和实发记录可对应的样本交给后续复核。"""
    assert status and result, '证据不足，回执缺失'
    assert task_id == status.get('task_id') == result.get('task_id'), '任务不匹配'
    assert status.get('status') in {'failed', 'succeeded', 'cancelled'}, '任务未完成'
    assert status['status'] == result.get('status'), '任务终态不一致'
    assert after, '证据不足，章节无法读取'
    if delivery == 'cancel':
        assert not receipts and result['status'] == 'cancelled'
        return
    assert receipts, '证据不足，实收记录不足，无法确认是否发送'
    assert len(receipts) == 1, '请求次数与预期不符'
    receipt = receipts[0]
    assert receipt.get('response'), '证据不足，实发记录缺失'
    if delivery == 'tool_calls':
        assert receipt['http'] == 200
        choice, = receipt['response']['choices']
        assert choice['finish_reason'] == delivery and choice['message']['tool_calls'] == expected(receipt['request'])
    elif delivery != 'error':
        assert receipt['http'] == 200
        choice, = receipt['response']['choices']
        assert choice['finish_reason'] == delivery, '结束信息不符'
        assert choice['message']['content'] == expected, '响应与预期不符'


def prepare_chapter(client, get, basis, note, merge_owner):
    save = dict(raw_text=basis.raw_text, source_identities=[], source_explanations=[note],
                expected_basis_version=get(CHAPTER)['basis_version'])
    if basis.identities:
        client.patch(CHAPTER, json=save).raise_for_status()
        save['expected_basis_version'] = get(CHAPTER)['basis_version']
        save['source_identities'] = [dict(i, source='manual', mentioned_only=False) for i in basis.identities]
    if merge_owner:
        assert basis.raw_text[11:14] == '工程师'
        save['source_identities'].append(dict(id='owner', name='工程师', start=11, end=14,
                                              excerpt='工程师', source='manual', mentioned_only=True))
        change = dict(source='owner', target='person-0', reason='两处工程师指同一人')
        draft = dict(source_identities=save['source_identities'], identity_changes=[change])
        preview = client.post(CHAPTER + '/identity-preview', json=draft).raise_for_status().json()['data']
        save['identity_changes'] = [dict(change, confirmation=preview['confirmation'])]
    saved = client.patch(CHAPTER, json=save)
    assert saved.is_success, saved.text


@contextmanager
def analyze(basis, answer, *, merge_owner=False, prior_answer=None, delivery="stop", draft_id=None, shared=False, rounds=(), final_reply=None, limits=None, interrupt=None, paused=None, change_source=False, during=None, expected_tools=None, candidate_requests=None, variant='', staged=False, verify_scope=False, extra_tools=(), mysql=False, takeover=None, raw_response=None, usage=None, worker_env=None):
    """通过人工说明中的本轮编号对应实收输入，初态准备任务与被测任务串行，分别核对回执。"""
    if (BACKEND / '.env').exists():
        raise RuntimeError('请在无 backend/.env 的干净工作树运行受控任务')
    key = str(uuid4())
    note = dict(id='manual', policy_version=2, excerpt='', text=f'合成章节编号 {key}',
                source_version=sha256(basis.raw_text.encode()).hexdigest())
    content = json.dumps(answer, ensure_ascii=False) if raw_response is None else raw_response
    if delivery == 'length':
        content = content[:-1]
    def after_method(request):
        result = request['messages'][-1]
        if (result['role'] == 'tool' and result['tool_call_id'] == rounds[-1][0][-1]['id']
                and '分别摘录支持和反驳' in result['content']):
            return content
        return '{}'

    release = Event()

    def hold(_request):
        assert release.wait(30)
        return final(_request) if final else content

    if takeover:
        assert mysql and not interrupt
        interrupt = "edit-takeover"
    if during or takeover:
        final = final_reply
        final_reply = hold
    answers = [*rounds, (final_reply or (after_method if rounds and rounds[-1][1] == 'tool_calls' else content), delivery)]
    if prior_answer is not None:
        assert delivery != "cancel"
        answers.insert(0, (json.dumps(prior_answer, ensure_ascii=False), "stop"))
    options = dict(worker_env or {})
    if limits:
        options['tighten'] = json.dumps(limits)
    provider_handler = partial(provider, usage=usage)
    if mysql:
        from .test_mysql_budget import measured
        provider_handler = measured
    with workload(iter(answers), worker_env=options, provider_handler=provider_handler, mysql=mysql, candidate_requests=candidate_requests, variant=variant) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        prepare_chapter(client, get, basis, note, merge_owner)
        worker = None if delivery == "cancel" else launch(interrupt=('staged' if staged is True else staged) or interrupt)
        if prior_answer is not None:
            setup = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4())))
            setup.raise_for_status()
            path = '/api/v1/film/tasks/' + setup.json()['data']['task_id']
            wait_for(worker, lambda: get(path + '/status')['status'] in {'failed', 'succeeded'})
            initial = get(path + '/result')
            print('初态准备任务', path, initial)
            assert initial['status'] == 'succeeded' and initial['result']['applied']
            assert initial['result']['events'] == get(CHAPTER)['understanding']['events']
            assert len(receipts) == 1
            receipts.clear()
        before = get(CHAPTER)
        history = get(CHAPTER + '/history')
        print('初态', before, '历史条数', len(history), flush=True)
        assert history and before['raw_text'] == basis.raw_text
        assert [row['name'] for row in before['source_identities']] == [i['name'] for i in basis.identities]
        def check_resources():
            for kind in ('actor', 'prop', 'scene', 'costume'):
                assert not get(f'/api/v1/studio/entities/{kind}?project_id=project')['items']

        if verify_scope:
            check_resources()
        started = monotonic()
        request = dict(request_id=key)
        endpoint = CHAPTER + '/analysis/tasks'
        if draft_id is not None:
            endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'
            note = dict(note, text=f'合成草稿编号 {draft_id}')
            request.update(project_id='project', chapter_id='chapter', draft_id=draft_id,
                           raw_text=basis.raw_text, source_explanations=[note],
                           source_identities=before['source_identities'])
        elif basis.authorized:
            request.update(scope='selection', basis_version=before['basis_version'],
                           spans=[dict(start=a, end=b) for a, b in basis.authorized])
        elif prior_answer is not None:
            request.update(scope='full', basis_version=before['basis_version'],
                           followup=dict(task_id=initial['task_id'], intent='reanalyze_with_new_budget'))
        accepted = client.post(endpoint, json=request)
        assert accepted.status_code == 201, accepted.text
        task = '/api/v1/film/tasks/' + accepted.json()['data']['task_id']
        if during or takeover:
            old = worker if takeover else None
            try:
                if old:
                    # 旧执行者已收到修正，只有接管者能继续发出结束请求。
                    wait_for(old, lambda: os.waitpid(old.pid, os.WNOHANG | os.WUNTRACED)[0])
                    assert len(receipts) == len(rounds) and receipts[-1]['http'] == 200
                    worker = launch()
                    interrupt = None
                wait_for(worker, lambda: len(receipts) == len(rounds) + 1)
                assert get(task + '/status')['status'] == 'running'
                if during:
                    during(client, task, before)
                protected = get(CHAPTER)
                protected_history = get(CHAPTER + '/history')
                if old:
                    if takeover == 'after':
                        release.set()
                        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'cancelled', 'succeeded'})
                    snapshot = get(task + '/result'), get(CHAPTER), get(CHAPTER + '/history')
                    old.send_signal(signal.SIGCONT)
                    assert old.wait(timeout=10) == 82
                    if takeover == 'after':
                        assert snapshot == (get(task + '/result'), get(CHAPTER), get(CHAPTER + '/history'))
                    else:
                        assert get(task + '/status')['status'] == 'running'
                        assert snapshot[1:] == (get(CHAPTER), get(CHAPTER + '/history'))
            finally:
                release.set()
                if old and old.poll() is None:
                    old.kill()
        if during:
            wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'cancelled', 'succeeded'})
            assert len(receipts) == len(rounds) + 1
            if not staged:
                assert basis.raw_text in str(receipts[0]['request'])
            assert get(CHAPTER) == protected and get(CHAPTER + '/history') == protected_history
            assert client.post(endpoint, json=request).raise_for_status().json()['data']['task_id'] == task.split('/')[-1]
            yield Run(before, protected, get(task + '/status'), get(task + '/result'), request, content, requests=tuple(r['request'] for r in receipts))
            assert get(CHAPTER) == protected and get(CHAPTER + '/history') == protected_history
            return
        if interrupt in ('adopted', 'chapter-committed'):
            assert worker.wait(timeout=40) == 82
            applied = get(task + '/result')
            chapter = get(CHAPTER)
            assert applied['status'] == 'succeeded' and applied['result']['applied']
            worker = launch()
            assert client.post(endpoint, json=request).raise_for_status().json()['data']['task_id'] == task.split('/')[-1]
            assert get(task + '/result') == applied and get(CHAPTER) == chapter
        elif interrupt and interrupt not in ('edits', 'without-chapter-edit'):
            assert worker.wait(timeout=40) == 81
            assert len(receipts) == int(interrupt[-1]) - int(interrupt.startswith('call'))
            assert get(task + '/status')['status'] == 'running'
            assert get(CHAPTER)['understanding'] == before['understanding']
            if paused:
                paused(client, task, before)
                protected = get(CHAPTER)
                protected_history = get(CHAPTER + '/history')
            if change_source:
                client.patch(CHAPTER, json=dict(raw_text='已修改正文。',
                                                expected_basis_version=before['basis_version'])).raise_for_status()
            worker = launch()
        if worker is None:
            cancellation = client.post(task + '/cancel', json={}).raise_for_status().json()['data']
            assert cancellation['effective_immediately']
        else:
            wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded', 'cancelled'})
        status = get(task + '/status')
        result = get(task + '/result')
        print('任务', task, '秒', monotonic() - started, '终态', status, '首次结果', result)
        after = get(CHAPTER)
        if verify_scope:
            count = len(receipts)
            assert client.post(endpoint, json=request).raise_for_status().json()['data']['task_id'] == result['task_id']
            assert get(task + '/result') == result and get(CHAPTER) == after
            check_resources()
            assert len(receipts) == count
        print('请求数', len(receipts), '合成用量' if mysql or usage else '提供方用量未知')
        if paused:
            assert len(receipts) == int(interrupt[-1]) - int(interrupt.startswith('call'))
            assert after == protected and get(CHAPTER + '/history') == protected_history
            yield Run(before, after, status, result, request, content)
            return
        if change_source:
            assert len(receipts) == int(interrupt[-1]) - int(interrupt.startswith('call'))
            assert result['task_id'] == accepted.json()['data']['task_id']
            assert after['raw_text'] == '已修改正文。'
            yield Run(before, after, status, result, {}, None)
            return
        for turn, (calls, reason) in zip(receipts, rounds):
            choice, = turn['response']['choices']
            assert turn['http'] == 200 and choice['finish_reason'] == reason
            if reason == 'stop':
                assert choice['message']['content'] == calls(turn['request'])
                continue
            if reason == 'length':
                assert choice['message']['content'] == calls
                continue
            if not callable(calls):
                assert choice['message']['tool_calls'] == calls
        expected = final_reply if delivery == 'tool_calls' else content
        require_evidence(accepted.json()['data']['task_id'], status, result, after, receipts[len(rounds):], expected, delivery)
        if worker is None:
            assert get(CHAPTER + '/history') == history
            print('启动 Worker 前取消，已证实未发送，结构与定位未进入')
            yield Run(before, after, status, result, {}, None)
            return
        if rounds and rounds[-1][1] == 'tool_calls':
            followup = receipts[-1]['request']['messages']
            assert followup[-1]['role'] == 'tool'
            last_calls = receipts[-2]['response']['choices'][0]['message']['tool_calls']
            assert followup[-1]['tool_call_id'] == last_calls[-1]['id']
            if not final_reply:
                assert '分别摘录支持和反驳' in followup[-1]['content']
            count = sum(len(r['response']['choices'][0]['message'].get('tool_calls', [])) for r in receipts[:-1])
            if expected_tools is not None:
                count = expected_tools
            assert f'工具 {count}/' in followup[0]['content']
            assert f'模型请求 {len(rounds)}/' in followup[0]['content']
        receipt = receipts[0]
        payload = json.loads(receipt['request']['messages'][-1]['content'])
        print('实收', payload, '实发', receipt.get('response'))
        if shared:
            system = receipt['request']['messages'][0]['content']
            assert '逐项核对事件前后状态' in system
            assert '完整覆盖 raw_text' in system
            assert 'lookup_source' not in system
            assert '分别摘录支持和反驳' not in system
            assert '剩余' in system
            # 草稿首次分析带入同文身份时，查证使用身份短编号。
            methods = {'lookup_source'} if draft_id and request['source_identities'] else {
                'load_source_method', 'search_source', 'submit_events', 'edit_event', 'event_progress'}
            assert {tool['function']['name'] for tool in receipt['request']['tools']} == {*methods, *extra_tools}
        if isinstance(staged, str):
            assert payload['raw_text'] == basis.raw_text[:int(staged.split('-')[1])]
        elif staged:
            assert payload['raw_text'] == ' ' * 22 + basis.raw_text[22:]
        elif not basis.authorized and 'segment_start' not in payload:
            assert payload['raw_text'] == basis.raw_text
        assert [i['name'] for i in payload['identities']] == [i['name'] for i in basis.identities]
        assert note['text'] in [row['text'] for row in payload['explanations']], '实收请求与本轮不匹配'
        if delivery == 'error':
            receipt = receipts[-1]
            assert receipt['http'] == 400 and receipt['response']['error']['message'] == 'synthetic unavailable'
            assert get(CHAPTER + '/history') == history
            print('末次请求提供方 HTTP 400')
            yield Run(before, after, status, result, payload, None)
            return
        choice, = receipts[-1]['response']['choices']
        actual = choice['message']['content']
        for field in ('raw_text', 'source_identities', 'source_explanations', 'manual_decisions'):
            assert after[field] == before[field]
        assert get(CHAPTER + '/history') == history
        yield Run(before, after, status, result, payload, actual, choice['finish_reason'],
                  receipts[0]['request']['messages'][0]['content'], tuple(r['request'] for r in receipts))


async def reject_other_creator(database, endpoint, **command):
    """另一同项目操作者用公开接口答复同一隔离库，不能代为增额或接受重复扣费。"""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from tests.directing.test_access import Team, ProjectAccess
    from tests.directing.test_api import client_for

    class Collaborator(Team):
        async def access_for(self, principal, project_id):
            return ProjectAccess.OPERATE if project_id == 'project' else ProjectAccess.NONE

    engine = create_async_engine(f'sqlite+aiosqlite:///{database}')
    try:
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with client_for(sessions, overrides=Collaborator().overrides()) as other:
            response = await other.post(endpoint, json=dict(request_id=str(uuid4()), **command))
            assert response.status_code == 409, response.text
    finally:
        await engine.dispose()
