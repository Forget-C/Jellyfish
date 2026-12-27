"""通过正式章节入口答复，核对Worker 重启前后 的回环请求。"""
import json
from time import monotonic, sleep
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, wait_for, workload

from .controlled import CHAPTER, provider
from .handover import candidate, inputs


@pytest.mark.parametrize('action', ['exhausted', 'background', 'answer', 'deny', 'unknown', 'defer',
                                    'refuse', 'stop', 'extend', 'reject', 'optional', 'stale', 'cancel', 'resolved', 'conflict'])
def test_answer(action):
    exercise(action)


def exercise(action, *, race=None):
    assert not (BACKEND / '.env').exists()
    options = {}
    args = dict(excerpt='林渡', question='此处指谁？', dependency='participant')
    call = dict(type='function', id='ask', function=dict(name='ask_creator', arguments=json.dumps(args)))
    if action == 'exhausted':
        options['tighten'] = json.dumps({'task': {'requests': 2}})
    if action == 'extend':
        options['tighten'] = json.dumps({'operation': {'requests': 1}})
        call['function'] = dict(name='load_source_method', arguments='{}')
    if action == 'optional':
        call['function']['arguments'] = json.dumps(dict(args, dependency='optional'))
    rounds = [([call], 'tool_calls'), (json.dumps(candidate(), ensure_ascii=False), 'stop')]
    needs_answer = action not in ('optional', 'extend')
    if needs_answer:
        submission = dict(name='submit_events', arguments=json.dumps(dict(request='events', body=candidate(), final=False)))
        rounds.insert(0, ([dict(type='function', id='submit', function=submission)], 'tool_calls'))
        rounds[-1] = ('{"done":true}', 'stop')
    if action in ('resolved', 'conflict'):
        rounds = rounds[:2] + rounds
    count = 2 if needs_answer else 1
    with workload(iter(rounds), worker_env=options, provider_handler=provider, mysql=race is not None) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def submit(**body):
            return client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4()), **body))

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                      expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        before = get(CHAPTER)
        worker = launch()
        task_id = submit(interactive=action != 'background').raise_for_status().json()['data']['task_id']
        task = '/api/v1/film/tasks/' + task_id
        wait_for(worker, lambda: get(task + '/status')['stage'] in {'awaiting_source_answer', 'finished'})
        waiting = get(task + '/result')['result']
        if action in ('background', 'exhausted'):
            assert len(receipts) == 2
            assert get(task + '/status')['stage'] == 'finished'
            if action == 'background':
                assert 'ask_creator' not in str(receipts[-1]['request']['tools'])
            else:
                assert len(waiting['events']) == 3
            return
        if action == 'optional':
            assert waiting['applied'] and len(receipts) == 2
            assert waiting['questions'][0]['excerpt'] == '林渡'
            assert 'pending' in str(receipts[-1]['request']['messages'][-1])
            return
        assert len(receipts) == count
        pending = waiting['pending']
        if action != 'extend':
            assert pending['question'] == args['question']
            assert pending['events'] == [1]
            assert get(CHAPTER)['understanding'] == before['understanding']
        assert waiting['budget']['task']['used']['requests'] == count
        if needs_answer:
            assert [event['action'] for event in waiting['verified']] == [
                '工程师在车间外', '阿旧误认所有者', '林渡澄清眼镜属于工程师']
            started = monotonic()
            worker.terminate()
            worker.wait(timeout=10)
            worker = launch()
            if action == 'answer':
                sleep(2)
            assert get(task + '/result')['result'] == waiting
            delay = monotonic() - started
        decision = dict(task_id=task_id, question_id=pending['id'], action=action, answer='林渡本人')
        def reject_old_answer():
            old = dict(decision, action='answer')
            if race:
                body = dict(request_id=str(uuid4()), decision=old)
                assert [r.status_code for r in race(client, body)] == [409, 409]
            else:
                assert submit(decision=old).status_code == 409

        if action == 'extend':
            decision.pop('answer')
            assert pending['scope'] == 'operation' and pending['resource'] == 'requests'
            assert submit(decision=dict(decision, action='answer', answer='继续')).status_code == 422
            assert submit(decision=dict(decision, amount=0)).status_code == 422
            decision['amount'] = 1
        elif action in ('reject', 'stop', 'deny', 'unknown', 'defer', 'refuse'):
            assert submit(decision=decision).status_code == 422
            decision.pop('answer')
            assert submit(decision=dict(decision, amount=1)).status_code == 422
        elif action == 'cancel':
            cancelled = client.post(task + '/cancel', json=dict(reason='撤回授权')).raise_for_status()
            assert cancelled.json()['data']['effective_immediately']
            wait_for(worker, lambda: get(task + '/status')['status'] == 'cancelled')
            terminal = get(task + '/result')
            assert terminal['status'] == 'cancelled'
            assert 'pending' not in terminal['result']
            assert terminal['result']['verified'] == waiting['verified']
            assert terminal['result']['budget']['stop_reason'] == '撤回授权'
            assert get(CHAPTER)['understanding'] == before['understanding']
            assert submit(interactive=True, followup=dict(task_id=task_id, intent='retry')).status_code == 409
            reject_old_answer()
            assert len(receipts) == count
            return
        elif action in ('resolved', 'conflict'):
            identities = [dict(row, source='manual', mentioned_only=False) for row in inputs(True).identities]
            identities[0].update(start=11, end=14)
            if action == 'conflict':
                identities.append(dict(identities[1], id='another'))
            client.patch(CHAPTER, json=dict(source_identities=identities,
                                          expected_basis_version=before['basis_version'])).raise_for_status()
            reject_old_answer()
            revised = submit(interactive=True, followup=dict(task_id=task_id, intent='reanalyze_with_new_budget'))
            new = '/api/v1/film/tasks/' + revised.raise_for_status().json()['data']['task_id']
            wait_for(worker, lambda: get(new + '/status')['stage'] in {'awaiting_source_answer', 'finished'})
            result = get(new + '/result')['result']
            assert 'resource' not in result.get('pending', {}), result.get('pending')
            if action == 'conflict':
                assert result['pending']['id'] != pending['id'] and len(receipts) == 4
            else:
                assert len(result['events']) == 4 and len(receipts) == 5
                reply = json.loads(receipts[-1]['request']['messages'][-1]['content'])
                assert reply['resolved'] == 'person-8' and reply['events'] == [1]
            assert get(CHAPTER)['source_identities'] == identities
            return
        elif action == 'stale':
            client.patch(CHAPTER, json=dict(raw_text='修改后', source_identities=[], source_explanations=[],
                                          expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
            reject_old_answer()
            assert len(receipts) == count
            assert get(task + '/status')['status'] == 'failed'
            assert submit(interactive=True, followup=dict(task_id=task_id, intent='revise')).status_code == 201
            return
        assert submit(decision=dict(decision, question_id='expired')).status_code == 409
        if race:
            body = dict(request_id=str(uuid4()), decision=decision)
            responses = race(client, body)
            assert sorted(r.status_code for r in responses) == [201, 201]
            accepted = next(r for r in responses if r.is_success)
            assert accepted.json()['data']['task_id'] == task_id
            receipt = accepted.json()['data']
            assert all(r.json()['data'] == receipt for r in responses)
            assert client.post(CHAPTER + '/analysis/tasks', json=body).json()['data'] == receipt
        else:
            receipt = submit(decision=decision).raise_for_status().json()['data']
            assert receipt['task_id'] == task_id
        assert submit(decision=decision).raise_for_status().json()['data'] == receipt
        wait_for(worker, lambda: get(task + '/status')['stage'] == 'finished')
        final = get(task + '/result')
        assert submit(decision=decision).raise_for_status().json()['data'] == receipt
        if action in ('reject', 'stop'):
            assert final['status'] == 'succeeded' and len(receipts) == count
            result = final['result']
            assert result['applied'] and 'pending' not in result
            assert not result['goal']['complete']
            assert result['events'] == waiting['verified'] == get(CHAPTER)['understanding']['events']
            assert submit(interactive=True, followup=dict(task_id=task_id, intent='retry')).status_code == 409
            assert submit(decision=dict(decision, action='answer', answer='继续')).status_code == 409
            return
        assert final['status'] == 'succeeded', final
        assert len(receipts) == count + 1
        if race:
            assert len(final['result']['decisions']) == 1
        if action == 'extend':
            budget = final['result']['budget']
            assert budget['operation']['limits'] == dict(waiting['budget']['operation']['limits'], requests=2)
            assert budget['operation']['used']['requests'] == 2
            assert budget['stages']['additional']['requests'] == 1
        else:
            assert final['result']['events'] == waiting['verified']
            after = get(CHAPTER)
            assert after['understanding']['events'] == waiting['verified']
            for key in ('raw_text', 'source_identities', 'manual_decisions'):
                assert after[key] == before[key]
            assert final['result']['decisions'][0]['action'] == action
            assert final['result']['budget']['task']['used']['tools'] == waiting['budget']['task']['used']['tools']
            reply = json.loads(receipts[-1]['request']['messages'][-1]['content'])
            assert reply['action'] == action and reply['events'] == [1]
            if action == 'answer':
                assert reply['answer'] == '林渡本人'
                assert final['result']['budget']['task']['used']['seconds'] - waiting['budget']['task']['used']['seconds'] < delay
        assert final['result']['budget']['task']['remaining']['requests'] == 2 - count


@pytest.mark.parametrize('scope', ['task', 'operation'])
def test_extend_time(scope):
    assert not (BACKEND / '.env').exists()
    options = {'tighten': json.dumps({scope: {'seconds': 0}})}
    rounds = [(json.dumps(candidate(), ensure_ascii=False), 'stop')]
    with workload(iter(rounds), worker_env=options, provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                      expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        worker = launch()
        endpoint = CHAPTER + '/analysis/tasks'
        accepted = client.post(endpoint, json=dict(request_id=str(uuid4()), interactive=True))
        task_id = accepted.raise_for_status().json()['data']['task_id']
        task = '/api/v1/film/tasks/' + task_id
        wait_for(worker, lambda: get(task + '/status')['stage'] in {'awaiting_source_answer', 'finished'})
        pending = get(task + '/result')['result']['pending']
        assert pending['scope'] == scope and pending['resource'] == 'seconds' and not receipts
        decision = dict(task_id=task_id, question_id=pending['id'], action='extend', amount=20)
        client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision)).raise_for_status()
        wait_for(worker, lambda: get(task + '/status')['stage'] in {'awaiting_source_answer', 'finished'})
        result = get(task + '/result')
        assert result['status'] == 'succeeded' and len(receipts) == 1
        assert result['result']['budget'][scope]['limits']['seconds'] == 20


def test_choice():
    from app.core.contracts.source_analysis import SourceDecision

    choice = SourceDecision(task_id='t', question_id='q', action='unknown')
    assert choice.answer is None
