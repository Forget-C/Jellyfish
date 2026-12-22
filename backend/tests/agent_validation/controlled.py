"""每个合成章节使用独立的临时数据库、API、Worker 和回环提供方。"""
from contextlib import contextmanager
from dataclasses import dataclass
from hashlib import sha256
from http.server import BaseHTTPRequestHandler
import json
from time import monotonic
from uuid import uuid4

from tests.simplification_baseline import BACKEND, wait_for, workload

CHAPTER = '/api/v1/studio/chapters/chapter'


@dataclass
class Run:
    before: dict
    after: dict
    status: dict
    result: dict
    payload: dict
    content: str


def provider(receipts, content):
    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            receipt = {'request': request}
            receipts.append(receipt)
            message = dict(role='assistant', content=next(content))
            response = dict(id='chatcmpl-synthetic', object='chat.completion', created=1700000000,
                            model='gpt-4o', choices=[dict(index=0, message=message, finish_reason='stop')])
            body = json.dumps(response).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(body)
            receipt['response'] = json.loads(body)

    return Provider


@contextmanager
def analyze(basis, answer, *, merge_owner=False, prior_answer=None, draft_id=None):
    """通过人工说明中的本轮编号对应实收输入，初态准备任务与被测任务串行，分别核对回执。"""
    if (BACKEND / '.env').exists():
        raise RuntimeError('请在无 backend/.env 的干净工作树运行受控任务')
    key = str(uuid4())
    note = dict(id='manual', policy_version=2, excerpt='', text=f'合成章节编号 {key}',
                source_version=sha256(basis.raw_text.encode()).hexdigest())
    content = json.dumps(answer, ensure_ascii=False)
    answers = [content]
    if prior_answer is not None:
        answers.insert(0, json.dumps(prior_answer, ensure_ascii=False))
    with workload(iter(answers), provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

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
        worker = launch()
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
        started = monotonic()
        request = dict(request_id=key)
        endpoint = CHAPTER + '/analysis/tasks'
        if draft_id is not None:
            endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'
            note = dict(note, text=f'合成草稿编号 {draft_id}')
            request.update(project_id='project', chapter_id='chapter', draft_id=draft_id,
                           raw_text=basis.raw_text, source_explanations=[note],
                           source_identities=before['source_identities'])
        elif prior_answer is not None:
            request.update(scope='full', basis_version=before['basis_version'])
        accepted = client.post(endpoint, json=request)
        assert accepted.status_code == 201, accepted.text
        task = '/api/v1/film/tasks/' + accepted.json()['data']['task_id']
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded'})
        status = get(task + '/status')
        result = get(task + '/result')
        print('任务', task, '秒', monotonic() - started, '终态', status, '首次结果', result)
        after = get(CHAPTER)
        print('请求数', len(receipts), '用量未知，未修正')
        assert status['task_id'] == result['task_id'] == accepted.json()['data']['task_id']
        assert status['status'] == result['status']
        assert len(receipts) == 1
        receipt = receipts[0]
        payload = json.loads(receipt['request']['messages'][-1]['content'])
        print('实收', payload, '实发', receipt.get('response'))
        assert payload['raw_text'] == basis.raw_text
        assert [i['name'] for i in payload['identities']] == [i['name'] for i in basis.identities]
        assert note['text'] in [row['text'] for row in payload['explanations']]
        choice, = receipt['response']['choices']
        assert choice['finish_reason'] == 'stop'
        actual = choice['message']['content']
        assert actual == content
        for field in ('raw_text', 'source_identities', 'source_explanations', 'manual_decisions'):
            assert after[field] == before[field]
        assert get(CHAPTER + '/history') == history
        yield Run(before, after, status, result, payload, actual)
