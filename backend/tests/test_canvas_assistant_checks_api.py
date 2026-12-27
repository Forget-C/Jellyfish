"""通过对话中断、真实检查任务和独立报告验证单次验收。"""
import asyncio
import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from app.models.llm import Model, ModelSettings
from app.task_worker import TaskWorker
from tests.canvas_urls import canvas_params, canvas_url
from tests.chat_events import read_chat_events, canvas_chat_url, read_canvas_chat_snapshot, observe_canvas_turn, wait_for_chat_event
from tests.test_generation_canvas_checks import duration_canvas, connect_check, save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize(('runtime', 'chapter', 'mode'), [
    (kind, chapter, mode)
    for kind, chapter in [('independent', False), ('scene', False), ('scene', True)]
    for mode in (['input', 'lost_write', 'unknown_write', 'product', 'quality', 'bad_quality', 'historical', 'silent', 'decline', 'stale', 'outside', 'incomplete', 'batch',
                  'materials', 'partial', 'cancel_partial', 'direct', 'rules', 'after_materials', 'advice', 'after', 'choose', 'draft'] if not chapter
                 else ['materials', 'partial', 'cancel_partial', 'stale', 'after_materials'])
], indirect=['runtime'])
async def test_one_time_assistant_check(runtime, monkeypatch, mode, chapter, tmp_path):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        if mode == 'choose':
            db.add(Model(id='alt', name='alternate', provider_id=runtime.provider_id, category='text'))
        db.add(ModelSettings(id=1, tenant_id='default', default_text_model_id=model.id, default_check_model_id=None if mode == 'rules' else model.id))

    client, url, doc = runtime.client, runtime.url, runtime.document
    if chapter:
        from app.api.v1.routes.studio.chapters import router as chapters_router
        runtime.app.include_router(chapters_router, prefix='/chapters')
        project = runtime.project_id
        (await client.post('/chapters', json={'id': 'chapter', 'project_id': project, 'title': '落日',
                                             'index': 1, 'raw_text': '她关上门。'})).raise_for_status()
        canvas = (await client.post('/chapters/chapter/canvases',
                                    params={'project_id': project, 'request_id': str(uuid4())})).raise_for_status().json()['data']
        url = canvas_url(f"/canvases/{project}/{canvas['id']}")
        canvas['document'].setdefault('cards', []).extend(doc['cards'])
        doc = canvas['document']
        runtime.canvas_id = canvas['id']
        runtime.url = url
        await save_canvas(client, url, doc, canvas['revision'])
    requirements = [] if mode == 'quality' else [{'id': 'saved', 'content': '长期要求'}]
    doc['cards'].append({'id': 'check', 'type': 'review.check', 'acceptance_requirements': requirements,
                         'check_model_id': runtime.model_id})
    if mode in ('batch', 'materials', 'partial', 'cancel_partial'):
        for key in ['first', 'second']:
            doc['cards'].append({'id': key, 'type': 'content.text', 'text': '动作' + key})
            connect_check(doc, key, edge_id=key)
        if mode in ('materials', 'partial', 'cancel_partial'):
            requirements[0]['document'] = {'segments': [
                *[{'id': key, 'kind': 'reference', 'source': {'canvas_id': runtime.canvas_id, 'card_id': key,
                  'port_id': 'text', 'position': 0}} for key in ['second', 'first']],
                {'id': 'body', 'kind': 'text', 'text': '长期要求'}]}
    if mode == 'rules':
        duration_canvas(doc)
    if mode == 'after_materials':
        doc['cards'].append({'id': 'other', 'type': 'content.text', 'text': '动作参考'})
        connect_check(doc, 'other', edge_id='other')
        requirements[0]['document'] = {'segments': [
            *[{'id': key, 'kind': 'reference', 'source': {'canvas_id': runtime.canvas_id, 'card_id': key,
              'port_id': 'text', 'position': 0}} for key in ['other', 'm']],
            {'id': 'body', 'kind': 'text', 'text': '长期要求'}]}
    connect_check(doc, source='model' if mode == 'rules' else 'm')
    await save_canvas(client, url, doc, 1)
    current = (await client.get(url)).json()['data']
    session = canvas_chat_url(url)
    args = {'card_id': 'check', 'focus': '核对换手'}
    if mode in ('batch', 'materials', 'partial', 'cancel_partial', 'direct', 'rules', 'choose'):
        args = {'card_id': 'check', 'stage': 'pre' if mode in ('direct', 'rules', 'choose') else 'post'}
        plan = (await client.get(url + '/checks/check/batch', params={**canvas_params(url), 'stage': args['stage']})).json()['data']
        if mode in ('partial', 'cancel_partial'):
            args['material_tokens'] = [next(row for row in plan if row.get('materials'))['materials'][0]['token']]
        if mode == 'choose':
            args['check_model_id'] = 'alt'
        args['keys'] = [entry['key'] for entry in plan if not entry.get('reason')]
        assert len(args['keys']) == (2 if mode == 'batch' else 1), plan
    if mode == 'outside':
        args['card_id'] = 'm'
    if mode == 'draft':
        current['document']['cards'][0]['prompt']['segments'][0]['text'] = '本地刚修改的内容'
    if mode == 'incomplete':
        args['run_id'] = 'not-enough'
    sent, calls, history = [], [], []
    original = httpx.AsyncClient.send

    async def respond(transport, request, **kwargs):
        if request.url.host != 'frozen.test':
            return await original(transport, request, **kwargs)
        body = json.loads(request.content)
        tools = [item['function']['name'] for item in body['tools']]
        sent.append(tools)
        seen = [item for item in body['messages'] if item['role'] == 'tool']
        if seen and 'keys' in args:
            review = next(card for card in json.loads(seen[0]['content'])['cards'] if card['id'] == 'check')
            history.extend(review.get('recent_reports', []))
            observed_keys = [entry['key'] for entry in review.get('check_plans', []) if entry['stage'] == args['stage']]
            if not all(key in observed_keys for key in args['keys']):
                args['keys'] = []
        if seen and mode in ('product', 'quality'):
            observed = json.loads(seen[0]['content'])['cards'][0]['recent_runs'][0]
            assert observed['node_id'] == args['node_id'] and observed['outputs'][0]['position'] == args['position']
        if len(seen) < 2:
            name, params = ('request_canvas_check', args) if seen else ('read_canvas', {'view': 'detail', 'include_history': True})
            reply = {'role': 'assistant', 'tool_calls': [{'id': name, 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(params)}}]}
        else:
            reply = {'role': 'assistant', 'content': '已核对请求。'}
        return httpx.Response(200, request=request, json={'id': 'answer', 'object': 'chat.completion',
            'created': 1, 'model': body['model'], 'choices': [{'index': 0, 'message': reply,
            'finish_reason': 'tool_calls' if 'tool_calls' in reply else 'stop'}]})

    class ModelResponse:
        def __init__(self, **_params):
            pass

        async def astream(self, messages):
            yield SimpleNamespace(content='固定文字产物')

        async def ainvoke(self, messages):
            data = json.loads(messages[1].content)
            calls.append(data)
            results = [{'item_id': row['item_id'], 'outcome': 'nonconforming', 'message': '有换手风险',
                        'submitted_excerpt': data.get('text', data.get('output_text')), 'suggestion': '核查动作'} for row in data['requirements']]
            return SimpleNamespace(content=json.dumps({'results': results}))

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    monkeypatch.setattr('app.task_worker.build_langchain_chat', ModelResponse)
    worker = TaskWorker(runtime.sessions)
    if mode in ('product', 'quality', 'bad_quality', 'silent'):
        await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        product, = (await client.get(url + '/checks/check/products')).json()['data']
        args.update({field: product[field] for field in ('run_id', 'node_id', 'position')})
        if mode != 'product':
            args.pop('focus')
            args['quality'] = 'motion' if mode == 'bad_quality' else 'consistency'
    text = {'product': '只验收这次结果是否换手', 'quality': '请专业审看这次结果的文字一致性', 'bad_quality': '请审看动作自然度',
            'historical': '按原依据复核旧报告', 'silent': '按已有要求验收这次结果'}.get(mode, '只验收这次输入是否换手')
    text = {'advice': '只建议如何验收，不要执行', 'batch': '批量验收两张内容卡', 'materials': '请验收两份材料的动作',
            'choose': '帮我选个模型验收 m 的输入', 'direct': '请用验收卡 check 按已有配置验收 m 的生成前输入'}.get(mode, text)
    if mode == 'rules':
        text = '请用验收卡 check 按已有配置验收 model 的生成前输入'
    if mode in ('after', 'after_materials'):
        received = await observe_canvas_turn(client, url, json={'request_id': 'produce', 'text': '生成两版，完成后验收' if mode == 'after_materials' else '生成一版，完成后验收',
            'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['model' if mode == 'rules' else 'm', 'check']}})
        assert received.detail['generation'], received.detail
        task = asyncio.create_task(worker.run())
        try:
            async with asyncio.timeout(15):
                while True:
                    history = (await read_canvas_chat_snapshot(client, url)).json()['data']['history']['turns']
                    generation = history[0]['generation']
                    if generation['review']['state'] == 'completed':
                        break
                    await asyncio.sleep(0.1)
        finally:
            worker.stopping.set()
            await task
        assert not calls and not (await client.get(url + '/checks/check/reports')).json()['data']
        runs = (await client.get(url + '/runtime')).json()['data']['runs']
        results = generation['review']['results']
        assert len(results) == len(runs) == (2 if mode == 'after_materials' else 1)
        if mode == 'after_materials':
            assert sum('已替换' in item['reply'] for item in results) == 1, results
        for result in results:
            if mode == 'after_materials' and '已替换' in result['reply']:
                assert '已替换' in result['reply'] and '预计调用' not in result['reply']
                continue
            assert all(word in result['reply'] for word in ['固定文字产物', 'check', '长期要求', '确认', '预计调用 1 次'])
            if mode == 'after_materials':
                node = next(run for run in runs if run['id'] == result['run_id'])['nodes'][0]
                assert node['result_set_id'] in result['reply'] and '动作参考' in result['reply'], results
        worker = TaskWorker(runtime.sessions)
        text = '请验收刚才的生成结果'
        plan = (await client.get(url + '/checks/check/batch', params={**canvas_params(url), 'stage': 'post'})).json()['data']
        args = {'card_id': 'check', 'stage': 'post', 'keys': [row['key'] for row in plan if not row.get('reason')]}
    command = {'request_id': 'once', 'text': text,
        'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['model' if mode == 'rules' else 'm', 'check']}}
    paused = await observe_canvas_turn(client, url, json=command)
    assert 'request_canvas_check' in sent[-1]
    if mode in ('bad_quality', 'historical', 'silent'):
        assert paused.event['type'] == 'turn.completed', paused.detail
        assert {'historical': '原依据', 'bad_quality': '不适用', 'silent': '专业审看'}[mode] in paused.detail['reply']
        assert not (await client.get(url + '/checks/check/reports')).json()['data']
        worker.text_pool.shutdown(wait=False)
        return
    if mode in ('outside', 'incomplete', 'advice', 'draft'):
        assert paused.event['type'] == 'turn.completed' and paused.detail['reply'].startswith('请')
        assert not (await client.get(url + '/checks/check/reports')).json()['data']
        worker.text_pool.shutdown(wait=False)
        return
    if mode == 'choose':
        assert paused.event['type'] == 'question.asked', paused.detail
        question = paused.detail['question']
        assert 'alternate' in question['text'] and '保存' in question['text']
        assert (await client.get(url)).json()['data']['document']['cards'][-1]['check_model_id'] == runtime.model_id
        answer = {'question_id': question['id'], 'answer': '确认保存'}
        assert (await client.post(session + '/turns/once/answer', json=answer)).status_code == 202
        done = await wait_for_chat_event(client, session, 'once', 'turn.completed', 'turn.interrupted')
        assert done['type'] == 'turn.completed', done
        assert (await client.get(url)).json()['data']['document']['cards'][-1]['check_model_id'] == 'alt'
        assert not (await client.get(url + '/checks/check/reports')).json()['data']
        assert not calls
        worker.text_pool.shutdown(wait=False)
        return
    if mode in ('batch', 'materials', 'partial', 'cancel_partial', 'direct', 'rules', 'after', 'after_materials'):
        if mode in ('direct', 'rules'):
            assert paused.event['type'] == 'turn.completed', paused.detail
            events = await read_chat_events(client, session)
            expected = '预计调用 0 次' if mode == 'rules' else '预计调用 1 次'
            assert any(e['type'] == 'message.updated' and expected in str(e['detail']) for e in events[:-1]), paused.detail
            done = paused.event
        else:
            assert paused.event['type'] == 'question.asked', paused.detail
            question = paused.detail['question']
            if mode in ('partial', 'cancel_partial'):
                assert '缺少' in question['text'] and 'first' in question['text']
                assert not calls
                answer = {'question_id': question['id'], 'answer': '补齐所需材料' if mode == 'partial' else '本次取消该条'}
                assert (await client.post(session + '/turns/once/answer', json=answer)).status_code == 202
                event = await wait_for_chat_event(client, session, 'once', 'turn.completed', 'question.asked', after=paused.event['cursor'])
                if mode == 'cancel_partial':
                    assert event['type'] == 'turn.completed' and not calls
                    assert not (await client.get(url + '/checks/check/reports')).json()['data']
                    worker.text_pool.shutdown(wait=False)
                    return
                question = event['detail']['question']
            materials = {'after': ['固定文字产物'], 'after_materials': ['固定文字产物', '动作参考']}.get(mode, ['first', 'second'])
            assert all(word in question['text'] for word in [*materials, '长期要求', 'frozen-model',
                '预计调用 2 次' if mode == 'batch' else '预计调用 1 次'])
            assert not (await client.get(url + '/checks/check/reports')).json()['data']
            answer = {'question_id': question['id'], 'answer': '确认验收'}
            assert (await client.post(session + '/turns/once/answer', json=answer)).status_code == 202
            done = await wait_for_chat_event(client, session, 'once', 'turn.completed', 'turn.interrupted')
            await client.post(session + '/turns/once/answer', json=answer)
        reports = (await client.get(url + '/checks/check/reports')).json()['data']
        assert len(reports) == len(args['keys']), done
        assert all(row['id'] in done['detail']['reply'] for row in reports)
        if mode in ('materials', 'partial', 'cancel_partial'):
            assert [item['source']['card_id'] for item in reports[0]['materials']] == ['second', 'first']
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
        assert len(calls) == sum(entry['estimated_calls'] for entry in plan if not entry.get('reason'))
        if mode in ('materials', 'partial', 'cancel_partial'):
            assert [row['text'] for row in calls[0]['materials']] == ['动作second', '动作first']
        if mode == 'batch':
            before = (await client.get(url + '/checks/check/reports')).json()['data']
            args['keys'] = args['keys'][:1]
            again = await observe_canvas_turn(client, url, json={'request_id': 'again', 'text': '按当前材料和要求重验第一份',
                'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['check']}})
            assert {item['report_id'] for item in history} == {report['id'] for report in before}
            assert again.event['type'] == 'question.asked' and '预计调用 1 次' in again.detail['question']['text']
            assert (await client.get(url + '/checks/check/reports')).json()['data'] == before
            answer = {'question_id': again.detail['question']['id'], 'answer': '确认验收'}
            assert (await client.post(session + '/turns/again/answer', json=answer)).status_code == 202
            await wait_for_chat_event(client, session, 'again', 'turn.completed')
            fresh, *retained = (await client.get(url + '/checks/check/reports')).json()['data']
            assert retained == before and fresh['id'] not in {row['id'] for row in before}
        if mode == 'after':
            assert calls[0]['output_text'] == '固定文字产物'
        return
    assert paused.event['type'] == 'question.asked', paused.detail
    question = paused.detail['question']
    assert all(text in question['text'] for text in ['m', '专业审看' if mode == 'quality' else '核对换手', 'frozen-model', '预计调用 1 次'])
    assert (await client.get(url + '/checks/check/reports')).json()['data'] == []
    if mode == 'stale':
        async with runtime.sessions.begin() as db:
            model = await db.get(Model, runtime.model_id)
            model.name = 'changed-after-confirmation-preview'
    if mode in ('lost_write', 'unknown_write'):
        import sqlite3

        def drop_trigger():
            # 后台写事务也在当前事件循环中推进，等待 SQLite 锁时让出执行权。
            with sqlite3.connect(tmp_path / 'runs.db') as database:
                database.execute('DROP TRIGGER expire_check_owner')

        with sqlite3.connect(tmp_path / 'runs.db') as database:
            boundary = ("canvas_assistant_events WHEN NEW.kind='tool.started'" if mode == 'unknown_write'
                        else 'generation_canvas_check_reports')
            database.execute(f'''CREATE TRIGGER expire_check_owner AFTER INSERT ON {boundary}
                BEGIN UPDATE canvas_assistant_sessions SET pending_token='lost', pending_until=CURRENT_TIMESTAMP
                WHERE canvas_id=NEW.canvas_id; END''')
    response = await client.post(session + '/turns/once/answer', json={
        'question_id': question['id'], 'answer': question['options'][int(mode == 'decline')]})
    assert response.status_code == 202, response.text
    if mode == 'unknown_write':
        await wait_for_chat_event(client, session, 'once', 'tool.started', after=response.json()['data']['cursor'])
        await asyncio.to_thread(drop_trigger)
        replay = await client.post(session + '/turns', json=command)
        assert replay.status_code == 202 and replay.json() == paused.receipt.json()
        interrupted = await wait_for_chat_event(client, session, 'once', 'turn.interrupted', 'turn.completed')
        assert interrupted['type'] == 'turn.interrupted'
        assert not (await client.get(url + '/checks/check/reports')).json()['data']
        assert len(sent) == 2 and not calls
        worker.text_pool.shutdown(wait=False)
        return
    if mode == 'lost_write':
        async with asyncio.timeout(8):
            while not (reports := (await client.get(url + '/checks/check/reports')).json()['data']):
                await asyncio.sleep(.02)
        [original_report] = reports
        await asyncio.to_thread(drop_trigger)
        replay = await client.post(session + '/turns', json=command)
        assert replay.status_code == 202 and replay.json() == paused.receipt.json()
        assert (await client.get(url + '/checks/check/reports')).json()['data'] == [original_report]
    done = await wait_for_chat_event(client, session, 'once', 'turn.completed', 'turn.interrupted')
    assert done['type'] == 'turn.completed', done
    if mode == 'lost_write':
        events = await read_chat_events(client, session)
        assert [e['payload']['tool_call_id'] for e in events if e['type'] == 'tool.completed'] == [
            'read_canvas', 'request_canvas_check']
    assert len(sent) == 2  # 核对范围后只提交验收，不再请求创作模型续写。
    if mode in ('decline', 'stale'):
        assert not (await client.get(url + '/checks/check/reports')).json()['data']
        worker.text_pool.shutdown(wait=False)
        return
    queued, = (await client.get(url + '/checks/check/reports')).json()['data']
    assert queued['scope'] == ('all' if mode == 'quality' else 'item') and queued['executions'][0]['status'] == 'queued'
    assert queued['id'] in done['detail']['reply']
    assert (await client.post(session + '/reset', json={'conversation_generation': 0})).is_success
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
    finally:
        worker.text_pool.shutdown(wait=False)
    report, = (await client.get(url + '/checks/check/reports')).json()['data']
    assert report['id'] == queued['id'] and len(calls) == 1
    if mode in ('product', 'quality'):
        assert report['product']['run_id'] == product['run_id'] and calls[0]['output_text'] == '固定文字产物'
    if mode == 'quality':
        assert '文字一致性' in str(calls[0]) and '穿帮' not in str(calls[0])
        assert all(item['label'] == '专业审看' and not item.get('standard') for item in report['items'])
        assert report['results'] and all(item['outcome'] == 'risk' and item['suggestion'] for item in report['results'])
    else:
        assert report['items'][0]['label'] == '本次专项' and report['results'][0]['outcome'] == 'nonconforming'
        assert [row['text'] for row in calls[0]['requirements']] == ['核对换手']
    assert (await client.get(url)).json()['data']['document'] == current['document']
    preview = (await client.get(url + '/checks/check')).json()['data']
    assert [item['requirement'] for item in preview['items'] if item.get('standard')] == ([] if mode == 'quality' else ['长期要求'])
    if mode in ('product', 'quality'):
        path = url + f"/checks/check/products/{product['run_id']}/{product['node_id']}/{product['position']}"
        later = (await client.get(path)).json()['data']
        assert not any(item['label'] in ('本次专项', '专业审看') for item in later['items'])
