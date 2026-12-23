"""隔离评估账本只向合成提供方发送请求。"""

import asyncio
import json

import httpx
import pytest

from tests.directing.evaluation_budget import EvaluationBudget


@pytest.mark.asyncio
async def test_worker_unknown_receipt_stops_even_a_different_stage(tmp_path):
    from app.models.llm import Model, Provider
    from app.task_worker import TaskWorker
    from tests.directing.test_api import client_for
    from tests.directing.test_store import database

    sent = []

    def timeout(request):
        sent.append(json.loads(request.content))
        raise httpx.ReadTimeout('模拟断线')

    path = tmp_path / 'round.sqlite'
    budget = EvaluationBudget(path)
    with budget.offline_httpx('81', timeout):
        async with database(tmp_path) as sessions, client_for(sessions) as client, httpx.AsyncClient() as external:
            async with sessions.begin() as db:
                db.add(Provider(tenant_id="default", id='text', provider_key='openai', name='text',
                                base_url='https://story.test/v1', api_key='fixture'))
                await db.flush()
                db.add(Model(id='model', name='gpt-4.1', category='text', provider_id='text',
                             params={'max_tokens': 32768, 'stream_usage': True}))
            chapter = '/api/v1/studio/projects/p1/directing/chapters/ch1'
            source = (await client.get(chapter)).json()['data']
            scene = (await client.post(chapter + '/sequences', json={
                'title': '店内', 'position': 0, 'source_version': source['source_version'],
                'span': {'start': 0, 'end': len('兄弟在店中交谈')},
            })).json()['data']
            tasks = f"{chapter}/sequences/{scene['id']}/storyboards"
            basis = (await client.get(tasks + '/basis')).json()['data']
            response = await client.post(tasks, json={'request_id': 'fixture', 'name': '分镜',
                'text_model_id': 'model', 'basis_token': basis['token'], 'interactive': True})
            assert response.is_success, response.text
            worker = TaskWorker(sessions, client=external)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=False)
    reopened = EvaluationBudget(path)
    assert len(sent) == 1
    assert sent[0]['stream'] and sent[0]['stream_options'] == {'include_usage': True}
    assert sent[0].get('max_tokens', sent[0].get('max_completion_tokens')) == 32768
    assert reopened.snapshot()['stopped']
    assert reopened.snapshot()['pending'] == 1
    async with httpx.AsyncClient(transport=reopened.transport('82', timeout)) as client:
        with pytest.raises(RuntimeError, match='停发'):
            await client.post('https://story.test/v1/chat/completions', json=sent[0])
    assert len(sent) == 1


def dispatch(path, stage, provider, **changes):
    with httpx.Client(transport=EvaluationBudget(path).transport(stage, provider)) as client:
        return client.post('https://story.test/v1/chat/completions', json={
            'messages': [{'role': 'tool', 'content': '合成工具结果'}], 'max_tokens': 32768, **changes})


def held_request(path, ready, release):
    def provider(request):
        ready.set()
        assert release.wait(15)
        return httpx.Response(200, json={'usage': {'prompt_tokens': 20, 'completion_tokens': 5}})

    dispatch(path, '83', provider)


def test_parallel_requests_cannot_spend_pending_output_twice(tmp_path):
    import multiprocessing
    ctx = multiprocessing.get_context('spawn')
    path = tmp_path / 'round.sqlite'
    ready, release = ctx.Event(), ctx.Event()
    process = ctx.Process(target=held_request, args=(path, ready, release))
    process.start()
    try:
        assert ready.wait(15)
        with pytest.raises(RuntimeError, match='额度'):
            dispatch(path, '83', lambda _: pytest.fail('超过 48000 输出额度'))
    finally:
        release.set()
        process.join(15)
    assert process.exitcode == 0
    assert EvaluationBudget(path).snapshot() == {
        'pending': 0, 'stopped': True, 'total': (1, 20, 5, 80)}


@pytest.mark.parametrize('changes', [
    {'max_tokens': 32769}, {'max_tokens': None}, {'max_tokens': True},
    {'max_completion_tokens': 100}, {'max_output_tokens': 90}, {'n': 2},
    {'messages': [{'role': 'tool', 'content': 'x' * 120000}]},
])
def test_unsafe_request_never_reaches_provider(tmp_path, changes):
    path = tmp_path / 'round.sqlite'
    with pytest.raises(RuntimeError):
        dispatch(path, '83', lambda _: pytest.fail('不应发送'), **changes)
    assert EvaluationBudget(path).snapshot() == {
        'pending': 0, 'stopped': True, 'total': (0, 0, 0, 0)}


@pytest.mark.parametrize('usage', [
    {}, {'prompt_tokens': 1, 'completion_tokens': 32769},
    {'prompt_tokens': 500, 'completion_tokens': 1},
    {'prompt_tokens': -1, 'completion_tokens': 1},
    {'prompt_tokens': True, 'completion_tokens': 1},
    {'prompt_tokens': 10, 'completion_tokens': 2, 'total_tokens': 13},
])
def test_unverifiable_usage_keeps_entire_reservation(tmp_path, usage):
    path = tmp_path / 'round.sqlite'
    before = []

    def provider(request):
        before.append(EvaluationBudget(path).snapshot()['total'])
        return httpx.Response(200, json={'usage': usage})

    with pytest.raises(RuntimeError, match='回执'):
        dispatch(path, '80-1', provider)
    assert EvaluationBudget(path).snapshot() == {
        'pending': 1, 'stopped': True, 'total': before[0]}


def test_last_allowed_call_stops_whole_round(tmp_path):
    path = tmp_path / 'round.sqlite'
    for _ in range(6):
        dispatch(path, '83', lambda _: httpx.Response(
            200, json={'usage': {'prompt_tokens': 10, 'completion_tokens': 1}}))
    assert EvaluationBudget(path).snapshot() == {
        'pending': 0, 'stopped': True, 'total': (6, 60, 6, 168)}


def stream_response(end='data: [DONE]\n\n', hits=4):
    usage = {'prompt_tokens': 10, 'completion_tokens': 2, 'total_tokens': 12,
             'prompt_cache_hit_tokens': hits, 'prompt_cache_miss_tokens': 6}
    return httpx.Response(200, headers={'Content-Type': 'text/event-stream'},
                          text=': ping\n\ndata: {"choices":[]}\n\ndata: '
                          + json.dumps({'choices': [], 'usage': usage}) + '\n\n' + end)


def test_stream_settles_only_after_final_usage_and_done(tmp_path):
    path = tmp_path / 'round.sqlite'
    response = dispatch(path, '80-1', lambda _: stream_response(), stream=True,
                        stream_options={'include_usage': True})
    assert response.text.endswith('[DONE]\n\n')
    assert EvaluationBudget(path).snapshot() == {
        'pending': 0, 'stopped': False, 'total': (1, 10, 2, 36)}


@pytest.mark.parametrize('changes', [{'hits': 5}, {'end': ''}, {'end': 'data: [DONE]\n\ndata: [DONE]\n\n'}])
def test_inconsistent_stream_keeps_reservation(tmp_path, changes):
    path = tmp_path / 'round.sqlite'
    with pytest.raises(RuntimeError, match='回执'):
        dispatch(path, '80-1', lambda _: stream_response(**changes), stream=True,
                 stream_options={'include_usage': True})
    state = EvaluationBudget(path).snapshot()
    assert state['pending'] == 1 and state['stopped'] and state['total'][2] == 32768


def crashed_request(path):
    import os
    dispatch(path, '80-1', lambda _: os._exit(17))


def test_restart_after_crash_blocks_another_stage(tmp_path):
    import multiprocessing
    path = tmp_path / 'round.sqlite'
    process = multiprocessing.get_context('spawn').Process(target=crashed_request, args=(path,))
    process.start()
    process.join(15)
    assert process.exitcode == 17
    with pytest.raises(RuntimeError, match='停发'):
        dispatch(path, '81', lambda _: pytest.fail('遗留在途请求'))
    state = EvaluationBudget(path).snapshot()
    assert state['pending'] == 1 and state['stopped'] and state['total'][2] == 32768


@pytest.mark.asyncio
async def test_sync_and_async_share_one_stop_even_with_transport_retries(tmp_path):
    budget = EvaluationBudget(tmp_path / 'round.sqlite')
    sent = []

    def provider(request):
        sent.append(request.url)
        raise httpx.ConnectError('模拟连接失败')

    url = 'https://story.test/v1/chat/completions'
    with budget.offline_httpx('80-1', provider):
        with httpx.Client(transport=httpx.HTTPTransport(retries=3)) as client:
            with pytest.raises(httpx.ConnectError):
                client.post(url, json={'max_tokens': 100})
        async with httpx.AsyncClient() as client:
            with pytest.raises(RuntimeError, match='停发'):
                await client.post(url, json={'max_tokens': 100})
    assert sent == [url]


@pytest.mark.parametrize('changes', [{'stream': True}, {'stream': 1}, {'n': True}])
def test_unknown_stream_or_count_refused_before_dispatch(tmp_path, changes):
    path = tmp_path / 'round.sqlite'
    with pytest.raises(RuntimeError, match='上界未知'):
        dispatch(path, '80-1', lambda _: pytest.fail('未请求用量或非法参数'), **changes)
    assert EvaluationBudget(path).snapshot()['total'][0] == 0


def test_other_host_has_no_proven_input_bound(tmp_path):
    budget = EvaluationBudget(tmp_path / 'round.sqlite')
    with budget.offline_httpx('80-1', lambda _: pytest.fail('无可靠输入上界')):
        with pytest.raises(RuntimeError, match='上界未知'):
            httpx.post('https://other.invalid/v1/chat/completions', json={'max_tokens': 100})
    assert budget.snapshot() == {'pending': 0, 'stopped': True, 'total': (0, 0, 0, 0)}


def test_stream_error_event_never_settles(tmp_path):
    path = tmp_path / 'round.sqlite'

    def provider(request):
        return httpx.Response(200, headers={'content-type': 'text/event-stream'},
                              text='event: error\ndata: {"message":"failed"}\n\n' + stream_response().text)

    with pytest.raises(RuntimeError, match='回执'):
        dispatch(path, '80-1', provider, stream=True, stream_options={'include_usage': True})
    assert EvaluationBudget(path).snapshot()['pending'] == 1


def test_meter_final_body_and_guard_remaining_margin(tmp_path):
    budget = EvaluationBudget(tmp_path / 'round.sqlite')
    posted = []
    body = dict(model='deepseek-flash', messages=[{'role': 'tool', 'content': '历史'}],
                tools=[{'type': 'function'}], max_tokens=32768, temperature=0.2,
                thinking={'type': 'disabled'})

    def provider(request):
        posted.append(budget.snapshot()['total'][:3])
        return httpx.Response(200, json={'usage': dict(prompt_tokens=600, completion_tokens=1,
            total_tokens=601, prompt_cache_hit_tokens=10, prompt_cache_miss_tokens=590)})

    with httpx.Client(transport=budget.meter('80-1', provider)) as client:
        url = 'https://story.test/v1/chat/completions'
        reply = client.post(url, json=body)
        assert posted == [(1, len(reply.request.content) + 4608, 32768)]
        assert budget.snapshot()['total'] == (1, 600, 1, 1208)
        body['messages'][0]['content'] = 'x' * 213000
        with pytest.raises(RuntimeError, match='额度'):
            client.post(url, json=body)
        assert len(posted) == 1 and budget.snapshot()['stopped']
