"""实际画布 Agent、专业 Skill、子任务和回环提供方的取材边界。"""
from http.server import ThreadingHTTPServer
import json
from threading import Event, Thread
import asyncio

import pytest

from app.api.identity import get_identity_provider
from app.core.identity import InvalidMembership, SingleUserIdentityProvider
from app.models.llm import Model, ModelSettings, Provider
from tests.agent_validation.controlled import provider
from tests.chat_events import canvas_chat_url, observe_canvas_turn, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store


class Membership(SingleUserIdentityProvider):
    def __init__(self):
        self.valid = True
        self.denied = Event()

    async def restore_for_replay(self):
        """Wait for execution denial before restoring membership for a fresh subscription."""
        assert await asyncio.to_thread(self.denied.wait, 5)
        self.valid = True

    async def resolve(self, **binding):
        if not self.valid:
            self.denied.set()
            raise InvalidMembership
        return await super().resolve(**binding)


@pytest.fixture
def local_agent(canvas_client):
    identity = Membership()
    canvas_client._transport.app.dependency_overrides[get_identity_provider] = lambda: identity
    receipts, cases = [], []
    with ThreadingHTTPServer(('127.0.0.1', 0), provider(receipts, iter(cases))) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield identity, receipts, cases, f'http://127.0.0.1:{server.server_port}/v1'
        finally:
            server.shutdown()
            thread.join()


async def prepare(client, url):
    async with client.canvas_sessions.begin() as db:
        source = await db.get(Provider, 'canvas-provider')
        source.base_url, source.api_key = url, 'only-loopback'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id=model.id))
    canvas = (await client.post('/canvases', json={'name': '分镜'})).json()['data']
    return f"/canvases/{canvas['id']}", {
        'request_id': 'specialist', 'text': '只看镜头',
        'context': {'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas'},
    }


def delegate():
    tasks = [{'id': 'independent', 'role': 'storyboard-design', 'task': '规划节拍'}]
    return [{'id': 'delegate', 'type': 'function', 'function': {
        'name': 'delegate_canvas_tasks', 'arguments': json.dumps({'tasks': tasks}),
    }}]


async def test_membership_lost_before_delegation(canvas_client, local_agent):
    identity, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)

    def revoke(_request):
        identity.valid = False
        return delegate()

    cases.extend([(revoke, 'tool_calls'), ('不应委派', 'stop'), ('不应继续', 'stop')])
    chat = canvas_chat_url(path)
    assert (await canvas_client.post(chat + '/turns', json=body)).status_code == 202
    await identity.restore_for_replay()
    event = await wait_for_chat_event(canvas_client, chat, body['request_id'], 'turn.interrupted', 'turn.completed')
    assert len(receipts) == 1
    assert event['type'] == 'turn.interrupted'


def read(call_id, **options):
    return [{'id': call_id, 'type': 'function', 'function': {
        'name': 'read_canvas', 'arguments': json.dumps(options),
    }}]


async def test_history_reference_cannot_escape_narrower_selection(canvas_client, local_agent):
    _, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)
    body['context']['draft']['cards'] = [
        {'id': 'first', 'type': 'content.text', 'text': '只读这一段'},
        {'id': 'other', 'type': 'content.text', 'text': '此前允许但本次排除'},
    ]
    cases.extend([(read('whole', view='detail'), 'tool_calls'), ('已查看', 'stop')])
    first = await observe_canvas_turn(canvas_client, path, json=body)
    assert first.event['type'] == 'turn.completed'
    assert '此前允许但本次排除' in str(receipts[-1]['request'])
    body['context'].update(scope='selection', card_ids=['first'])
    body.update(request_id='narrower')
    cases.extend([(read('past', read_reference={'turn_id': 'specialist', 'tool_call_id': 'whole'}),
                   'tool_calls'), ('仅核对本次范围', 'stop')])
    next_turn = await observe_canvas_turn(canvas_client, path, json=body)
    assert next_turn.event['type'] == 'turn.completed'
    assert len(receipts) == 4
    assert all('此前允许但本次排除' not in str(call['request']) for call in receipts[2:])


async def test_specialist_receives_only_selected_card_and_no_tools(canvas_client, local_agent):
    _, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)
    body['context'].update(scope='selection', card_ids=['first'])
    body['context']['draft']['cards'] = [
        {'id': 'first', 'type': 'content.text', 'text': '此处允许审看'},
        {'id': 'other', 'type': 'content.text', 'text': '不在用户原选区'},
    ]
    def ask(task_id, **params):
        call, = delegate()
        call['id'] = task_id
        args = json.loads(call['function']['arguments'])
        args['tasks'][0].update(params)
        call['function']['arguments'] = json.dumps(args)
        return [call]

    cases.extend([
        (ask('forged', user_id='another-member', tenant_id='another-tenant'), 'tool_calls'),
        (ask('outside', card_ids=['other']), 'tool_calls'),
        (ask('allowed', card_ids=['first']), 'tool_calls'),
        ('专项建议', 'stop'), ('已经审看', 'stop'),
    ])
    turn = await observe_canvas_turn(canvas_client, path, json=body)
    assert turn.event['type'] == 'turn.completed'
    assert len(receipts) == 5
    child = receipts[3]['request']
    assert not child.get('tools')
    assert '此处允许审看' in str(child)
    assert '不在用户原选区' not in str(receipts)
    assert 'only-loopback' not in str(receipts)
    assert 'another-tenant' not in str(child)
    assert turn.detail['subtasks'][0]['skills']
    assert '专项建议' in str(receipts[4]['request'])


async def test_resume_rechecks_origin_of_cross_canvas_evidence(canvas_client, local_agent):
    _, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)
    source = (await canvas_client.post('/canvases', json={'name': '原始依据'})).json()['data']
    external = f"/canvases/{source['id']}"
    saved = await canvas_client.put(external, json={
        'request_id': 'source', 'expected_revision': source['revision'],
        'document': {**source['document'], 'cards': [{'id': 'one', 'type': 'content.text', 'text': '旧证据'}]},
    })
    assert saved.status_code == 200
    body.update(canvas_references=[{'canvas_id': source['id'], 'card_ids': ['one']}])
    question = {'question': '优先处理哪部分？', 'options': ['镜头', '构图']}
    cases.extend([([{'id': 'ask', 'type': 'function', 'function': {
        'name': 'ask_canvas_question', 'arguments': json.dumps(question),
    }}], 'tool_calls'), ('无需外发', 'stop')])
    first = await observe_canvas_turn(canvas_client, path, json=body)
    assert first.event['type'] == 'question.asked'
    assert '旧证据' in str(receipts[0]['request'])
    changed = await canvas_client.put(external, json={
        'request_id': 'change', 'expected_revision': saved.json()['data']['revision'],
        'document': source['document'],
    })
    assert changed.status_code == 200
    session = canvas_chat_url(path)
    answer = await canvas_client.post(session + '/turns/specialist/answer', json={
        'question_id': first.detail['question']['id'], 'answer': '镜头',
    })
    assert answer.status_code == 202, answer.text
    event = await wait_for_chat_event(canvas_client, session, 'specialist', 'turn.interrupted', 'turn.completed',
                                      after=answer.json()['data']['cursor'])
    assert event['type'] == 'turn.interrupted'
    assert len(receipts) == 1


async def test_invalidated_source_excluded_from_reused_history(canvas_client, local_agent):
    _, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)
    source = (await canvas_client.post('/canvases', json={'name': '来源'})).json()['data']
    external = f"/canvases/{source['id']}"
    saved = await canvas_client.put(external, json={
        'request_id': 'original', 'expected_revision': source['revision'],
        'document': {**source['document'], 'cards': [{'id': 'one', 'type': 'content.text', 'text': '旧证据'}]},
    })
    assert saved.status_code == 200
    body.update(canvas_references=[{'canvas_id': source['id'], 'card_ids': ['one']}])
    cases.extend([('依据旧证据的结果', 'stop'), ('另行设计', 'stop')])
    first = await observe_canvas_turn(canvas_client, path, json=body)
    assert first.event['type'] == 'turn.completed'
    changed = await canvas_client.put(external, json={
        'request_id': 'change', 'expected_revision': saved.json()['data']['revision'],
        'document': source['document'],
    })
    assert changed.status_code == 200
    second = await observe_canvas_turn(canvas_client, path, json={'request_id': 'fresh', 'text': '另行设计'})
    assert second.event['type'] == 'turn.completed'
    assert len(receipts) == 2
    assert '旧证据' not in str(receipts[1]['request'])


@pytest.mark.parametrize('loss', ['before', 'reply', 'retry', 'retry_allowed', 'none', 'linked', 'waiting'])
async def test_automatic_review_requires_live_authority(canvas_client, local_agent, loss):
    """公开预演与独立审看之间、审看回包与签发之间均须保有原成员资格。"""
    from tests.chat_events import canvas_chat_action_url

    identity, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)
    draft = body['context']['draft']
    draft['cards'] = [{'id': 'target', 'type': 'model.video', 'prompt': {'segments': [
        {'kind': 'text', 'id': 'first', 'text': '快速推近'},
    ]}}]
    saved = await canvas_client.put(path, json={'request_id': 'save', 'document': draft, 'expected_revision': 0})
    revision = saved.json()['data']['revision']
    await canvas_client.patch(path + '/assistant/approval', json={'approval_mode': 'automatic'})
    body['context'].update(scope='selection', card_ids=['target'], revision=revision)
    body.update(text='把这张卡的推近放慢')
    change = {'card_id': 'target', 'target': {'kind': 'video_prompt_segment', 'segment_id': 'first'}, 'text': '缓慢推近'}
    args = {'groups': [{'title': '字段', 'changes': [{'kind': 'edit_field', 'change': change}]}]}

    def approve(_request):
        if loss == 'linked':
            return '{"decision":"manual","reason":"保留原提案"}'
        identity.valid = loss != 'reply'
        return '{"decision":"approve","reason":"符合原要求"}'

    cases.extend([(read('context'), 'tool_calls'), ([{'id': 'edit', 'type': 'function', 'function': {
        'name': 'preview_canvas_changes', 'arguments': json.dumps(args),
    }}], 'tool_calls'), ('修改建议已准备', 'stop'), (approve, 'stop')])
    turn = await observe_canvas_turn(canvas_client, path, json=body)
    assert turn.detail['automatic_approval']
    if loss.startswith('retry'):
        async with canvas_client.canvas_sessions.begin() as db:
            model = await db.get(Model, 'canvas-text')
            model.params = {'use_responses_api': True, 'max_retries': 1}

        def unavailable(_request):
            identity.valid = loss != 'retry'
            return 'unavailable'

        cases[-1:] = [(unavailable, 503), ('stop retrying', 400)]
    if loss in ('linked', 'waiting'):
        question = {'question': '继续调整吗？', 'options': ['继续', '停止']}
        ask = [{'id': 'ask', 'type': 'function', 'function': {
            'name': 'ask_canvas_question', 'arguments': json.dumps(question),
        }}]
        cases.insert(-1, (ask, 'tool_calls') if loss == 'waiting' else ('保留原案', 'stop'))
        linked = dict(body, request_id='second', retry=dict(mode='linked', source_request_id=body['request_id']))
        successor = await observe_canvas_turn(canvas_client, path, json=linked)
        if loss == 'waiting':
            assert successor.event['type'] == 'question.asked'
        else:
            assert successor.detail['operation']['settled_requests'] == 4
    identity.valid = loss != 'before'
    response = await canvas_client.post(canvas_chat_action_url(path, '/proposals/specialist'), json={
        'action': 'approve', 'approval_mode': 'automatic', 'decision_id': 'auto', 'expected_revision': revision,
    })
    identity.valid = True
    if loss == 'waiting':
        assert len(receipts) == 4
        assert (await canvas_client.get(path)).json()['data']['revision'] == revision
        return
    if loss == 'linked':
        assert response.json()['data']['automatic_review']['status'] == 'manual_required'
        assert len(receipts) == 5
        cases.append(('结束', 'stop'))
        command = dict(body, request_id='third', retry=dict(mode='linked', source_request_id='second'))
        third = await observe_canvas_turn(canvas_client, path, json=command)
        assert len(receipts) == 6
        assert third.detail['operation']['settled_requests'] == 6
        return
    assert len(receipts) == (3 if loss == 'before' else 4)
    if loss.startswith('retry'):
        assert 'input' in receipts[-1]['request']
    if loss != 'before':
        assert not receipts[-1]['request'].get('tools')
        assert '独立的画布审批复核员' in str(receipts[-1]['request'])
    assert 'only-loopback' not in str(receipts)
    assert response.status_code == (200 if loss in ('none', 'retry_allowed') else 403), response.text
    if loss == 'retry_allowed':
        assert response.json()['data']['automatic_review']['status'] == 'unavailable'
    after = (await canvas_client.get(path)).json()['data']
    assert after['revision'] == revision + (loss == 'none')


async def test_final_reply_loses_membership_before_publication(canvas_client, local_agent):
    """最后一次回复迟到时，原轮次不能继续发布或获得新的执行授权。"""
    identity, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)

    def revoke(_request):
        identity.valid = False
        return '不得发布的迟到内容'

    cases.extend([(read('context'), 'tool_calls'), (revoke, 'stop')])
    chat = canvas_chat_url(path)
    assert (await canvas_client.post(chat + '/turns', json=body)).status_code == 202
    await identity.restore_for_replay()
    event = await wait_for_chat_event(canvas_client, chat, body['request_id'], 'turn.interrupted', 'turn.completed')
    assert len(receipts) == 2
    assert event['type'] == 'turn.interrupted'
    assert '不得发布的迟到内容' not in str(event)


@pytest.mark.parametrize('revoke_at', [1, 2, None])
async def test_preview_repair_rechecks_each_attempt(canvas_client, local_agent, revoke_at):
    """同一预演最多三次。回包时失去成员资格不能继续自动修正。"""
    identity, receipts, cases, url = local_agent
    path, body = await prepare(canvas_client, url)
    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'unsupported'}}
    body['text'] = '把镜头设计写入画布'

    def invalid(_request):
        identity.valid = len(receipts) != revoke_at
        change = {'card_id': 'missing', 'target': {'kind': 'card_text'}, 'text': f'俯拍 {len(receipts)}'}
        return json.dumps({'reply': '俯拍街道', 'groups': [
            {'title': '镜头说明', 'changes': [{'kind': 'edit_field', 'change': change}]},
        ]}, ensure_ascii=False)

    cases.extend([(invalid, 'stop')] * 3)
    chat = canvas_chat_url(path)
    assert (await canvas_client.post(chat + '/turns', json=body)).status_code == 202
    if revoke_at:
        await identity.restore_for_replay()
    event = await wait_for_chat_event(canvas_client, chat, body['request_id'], 'turn.interrupted', 'turn.completed')
    assert len(receipts) == (revoke_at or 3)
    assert event['type'] == ('turn.interrupted' if revoke_at else 'turn.completed')
    for used, receipt in enumerate(receipts[1:], start=1):
        prompt = receipt['request']['messages'][-1]['content']
        feedback = json.loads(prompt.split('工具回执：', 1)[1])
        assert feedback['preview_attempts'][0]['remaining'] == 3 - used
