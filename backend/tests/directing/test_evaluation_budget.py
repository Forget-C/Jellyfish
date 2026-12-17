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
    async with database(tmp_path) as sessions, client_for(sessions) as client, httpx.AsyncClient(
        transport=budget.transport('81', timeout)
    ) as external:
        async with sessions.begin() as db:
            db.add(Provider(id='text', provider_key='openai', name='text',
                            base_url='https://story.test/v1', api_key='fixture'))
            await db.flush()
            db.add(Model(id='model', name='gpt-4.1', category='text', provider_id='text',
                         params={'max_tokens': 32768}))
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
