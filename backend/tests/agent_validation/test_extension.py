import asyncio
import json
import pytest
from uuid import uuid4

from tests.simplification_baseline import wait_for, workload
from app.services.chapters.source_agent import extension_plan
from .controlled import CHAPTER, provider, reject_other_creator
from .handover import candidate, inputs
from .test_first_read import call


def test_resource_gap():
    need = dict(requests=2, tools=1, input=800, output=200)
    report = dict(task=dict(remaining=dict(need, requests=0), reserved={}),
                  operation=dict(remaining=need, reserved={}), max_input=900, max_output=300)
    assert extension_plan(report, need) == [dict(scope='task', resource='requests', amount=2)]
    assert not extension_plan(dict(report, max_input=300), need)
    report['operation']['reserved']['output'] = 200
    assert not extension_plan(report, need)


@pytest.mark.parametrize('mode', ['deliver', 'repeat', 'empty', 'partial', 'all'])
def test_evidence_then_extend(mode):
    env = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":1}}'}
    if mode in ('partial', 'all'):
        env['JELLYFISH_SOURCE_LIMITS'] = '{"task":{"requests":1,"output":256},"operation":{"requests":1}}'
    rounds = [([call('first', query='工程师')], 'tool_calls'), (json.dumps(candidate(), ensure_ascii=False), 'stop')]
    if mode == 'repeat':
        rounds[1] = ([call('again', query='工程师')], 'tool_calls')
    if mode == 'empty':
        rounds[0] = ([call('empty', query='不存在')], 'tool_calls')
    with workload(iter(rounds), worker_env=env, provider_handler=provider,
                  variant='C', candidate_requests=3) as (client, database, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        endpoint = CHAPTER + '/analysis/tasks'
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                       expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        worker = launch()
        key = client.post(endpoint, json=dict(request_id=str(uuid4()), interactive=True)).raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + key
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        if mode == 'empty':
            assert 'pending' not in result and len(receipts) == 1
            return
        pending = result['pending']
        if mode in ('partial', 'all'):
            gaps = pending['increments']
            assert [(g['scope'], g['resource']) for g in gaps] == [
                ('task', 'requests'), ('task', 'output'), ('operation', 'requests')]
            def approve(item, grants):
                decision = dict(task_id=key, question_id=item['id'], action='extend', increments=grants)
                return client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision))

            assert approve(pending, [dict(gaps[0], amount=0)]).status_code == 422
            assert approve(pending, [gaps[0], gaps[0]]).status_code == 422
            assert approve(pending, [dict(gaps[0], resource='corrections')]).status_code == 422
            if mode == 'partial':
                first = [gaps[0], dict(gaps[1], amount=1)]
                receipt = approve(pending, first).raise_for_status().json()['data']
                assert approve(pending, first).json()['data'] == receipt
                partial = get(path + '/result')['result']
                assert len(receipts) == 1 and partial['budget']['task']['remaining']['requests'] == 1
                pending = partial['pending']
                assert pending['increments'] == [dict(gaps[1], amount=gaps[1]['amount']-1), gaps[2]]
            approve(pending, pending['increments']).raise_for_status()
        else:
            assert pending['increments'] == [dict(scope='operation', resource='requests', amount=1)]
            assert pending['cost'] is None and pending['evidence'] and len(receipts) == 1
            decision = dict(task_id=key, question_id=pending['id'], action='extend', amount=1)
            if mode == "deliver":
                asyncio.run(reject_other_creator(database, endpoint, decision=decision))
                assert len(receipts) == 1
                assert get(path + '/result')['result']['pending'] == pending
            client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision)).raise_for_status()
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        if mode == 'repeat':
            assert len(receipts) == 2 and 'pending' not in result
            assert '无进展' in result['budget']['stop_reason']
            from .test_admission import execute
            previous = key
            for _ in range(2):
                body = dict(request_id=str(uuid4()), interactive=True, followup=dict(intent='retry', task_id=previous))
                child = execute(client, worker, client.post(endpoint, json=body))
                operation = child['result']['budget']['operation']
                assert operation['limits']['requests'] == operation['used']['requests'] == 2
                assert len(receipts) == 2 and child['status'] == 'failed'
                assert get(path + '/result')['result'] == result
                previous = child['task_id']
            return
        assert len(receipts) == 2 and result['events'] == get(CHAPTER)['understanding']['events']
        assert result['budget']['operation']['used']['requests'] == 2
        if mode in ('partial', 'all'):
            task = result['budget']['task']
            assert task['limits']['requests'] == 2 and task['limits']['output'] == 256 + gaps[1]['amount']
            for scope in ('task', 'operation'):
                view = result['budget'][scope]
                assert result['budget']['accepted']['limits'][scope]['requests'] == 1
                assert view['settled']['requests'] == 2 and view['remaining']['requests'] == 0
                assert not any(view['reserved'].values())
        else:
            assert result['budget']['task']['limits']['requests'] == 3


@pytest.mark.parametrize('mode', ['full', 'selection', 'direct', 'edited_retry', 'terminal_retry', 'resume', 'partial', 'stale', 'ordinary', 'reject', 'stop', 'cancel', 'revoke'])
def test_repair_after_evidence(mode):
    from app.core.contracts.source_analysis import LocatedEvent
    from .test_handover import assert_handover
    from .test_full_path import submit, expand, verified_edit
    from .test_owner_correction import repair, finish, missing_owner_ref

    ordinary = mode == "ordinary"
    rounds = [([call('first', query='工程师', offset=40)], 'tool_calls'), (submit, 'tool_calls'),
              (expand, 'tool_calls'), (verified_edit, 'tool_calls'), (finish, 'stop')]
    env = {'JELLYFISH_SOURCE_AGENT': '1'}
    if ordinary:
        env['JELLYFISH_SOURCE_LIMITS'] = '{"task":{"tools":2,"corrections":0}}'
        rounds = rounds[:2] + [(repair, 'tool_calls'), (finish, 'stop')]
    with workload(iter(rounds), worker_env=env, provider_handler=provider,
                  variant='C', candidate_requests=3) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        endpoint = CHAPTER + '/analysis/tasks'
        basis = inputs(True)
        if mode == "selection":
            basis.raw_text += "门外响起脚步声。"
        save = dict(raw_text=basis.raw_text, source_identities=[], source_explanations=[],
                    expected_basis_version=get(CHAPTER)['basis_version'])
        client.patch(CHAPTER, json=save).raise_for_status()
        save['expected_basis_version'] = get(CHAPTER)['basis_version']
        save['source_identities'] = [dict(i, source='manual', mentioned_only=False) for i in basis.identities]
        save['source_identities'].append(dict(id='owner', name='工程师', start=11, end=14,
                                              excerpt='工程师', source='manual', mentioned_only=True))
        change = dict(source='owner', target='person-0', reason='两处工程师指同一人')
        draft = dict(source_identities=save['source_identities'], identity_changes=[change])
        preview = client.post(CHAPTER + '/identity-preview', json=draft).raise_for_status().json()['data']
        save['identity_changes'] = [dict(change, confirmation=preview['confirmation'])]
        client.patch(CHAPTER, json=save).raise_for_status()
        worker = launch()
        request = dict(request_id=str(uuid4()), interactive=mode not in ("direct", "edited_retry", "terminal_retry", "full", "selection"))
        if mode in ("full", "selection"):
            request.update(scope=mode, basis_version=get(CHAPTER)["basis_version"])
            if mode == "selection":
                request["spans"] = [dict(start=0, end=46)]
        key = client.post(endpoint, json=request).raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + key
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        if mode in ('direct', 'terminal_retry', 'edited_retry', 'resume'):
            assert result['budget']['search_results'] == ['完整', '完整']
            assert missing_owner_ref(receipts[2]['request'])
        if not request['interactive']:
            from .test_admission import execute

            assert result['applied'] and result['events'] == get(CHAPTER)['understanding']['events']
            assert result['pending_relations'] and not result['goal']['complete']
            assert result['correction_stop'] == '任务模型请求次数已达上限'
            assert len(receipts) == 3 and result['budget']['task']['remaining']['requests'] == 0
            if mode == 'direct':
                return
            retry = dict(request, request_id=str(uuid4()), followup=dict(task_id=key, intent='retry'))
            before = get(CHAPTER)
            history = get(CHAPTER + '/history')
            if mode in ('full', 'selection'):
                assert client.post(endpoint, json=retry).status_code == 409
                retry.update(basis_version=before['basis_version'])
                changed = dict(retry, scope='selection', spans=[dict(start=8, end=22)])
                assert client.post(endpoint, json=changed).status_code == 409
            if mode == 'edited_retry':
                client.patch(CHAPTER, json=dict(raw_text='原文已变更。', source_identities=[], source_explanations=[],
                                               expected_basis_version=before['basis_version'])).raise_for_status()
                assert client.post(endpoint, json=retry).status_code == 409
                assert len(receipts) == 3
                return
            child = execute(client, worker, client.post(endpoint, json=retry))
            assert child['task_id'] != key and get(path + '/result')['result'] == result
            assert client.post(endpoint, json=retry).json()['data']['task_id'] == child['task_id']
            assert len(receipts) == 3 and get(CHAPTER + '/history') == history
            assert get(CHAPTER)['understanding'] == before['understanding']
            outcome = child['result']
            assert outcome['pending_relations'] == [[1, 0, 2]] and not outcome['goal']['complete']
            assert outcome['correction_stop'] == '剩余额度不足以复核'
            assert outcome['goal']['target'] == result['goal']['target'] == [[0, 46]]
            for scope in ('task', 'operation'):
                budget = outcome['budget'][scope]
                assert budget['limits'] == result['budget'][scope]['limits']
                for resource in ('requests', 'tools', 'corrections', 'input', 'output'):
                    assert budget['used'][resource] == result['budget'][scope]['used'][resource]
            return
        assert 'pending' in result, result['budget']['stop_reason']
        pending = result['pending']
        if ordinary:
            assert pending['increments'] == [dict(scope='task', resource=k, amount=1)
                                             for k in ('requests', 'tools', 'corrections')]
            decision = dict(task_id=key, question_id=pending['id'], action='extend', increments=pending['increments'])
        else:
            assert pending['increments'] == [dict(scope='task', resource='requests', amount=2)]
            assert pending['unresolved'] == [[8, 22]] and len(receipts) == 3
            assert pending['verified_count'] > 0
            assert '修正关系' in pending['purpose'] and '可拒绝' in pending['question']
            assert pending['expected']['requests'] == 2 and pending['expected']['tools'] == 1
            decision = dict(task_id=key, question_id=pending['id'], action='extend', amount=2)
            worker.terminate()
            worker.wait(timeout=10)
            worker = launch()
            assert get(path + '/result')['result']['pending'] == pending
            used = result['budget']['task']['used']
            assert (used['requests'], used['tools'], used['corrections']) == (3, 3, 1)

        def respond(payload):
            return client.post(endpoint, json=dict(request_id=str(uuid4()), decision=payload))

        if mode in ('reject', 'stop', 'cancel', 'revoke'):
            before = get(CHAPTER)
            history = get(CHAPTER + '/history')
            decision = dict(task_id=key, question_id=pending['id'], action=mode)

            def resolve():
                if mode == 'cancel':
                    return client.post(path + '/cancel', json={}).raise_for_status().json()['data']
                return respond(decision).raise_for_status().json()['data']

            receipt = resolve()
            assert resolve() == receipt
            late = dict(decision, action='extend', amount=2)
            assert respond(late).status_code == 409
            retry = dict(request, request_id=str(uuid4()), followup=dict(task_id=key, intent='retry'))
            assert client.post(endpoint, json=retry).status_code == 409
            result = get(path + '/result')['result']
            assert 'pending' not in result
            reason = dict(reject='拒绝', stop='保留', revoke='撤销', cancel='取消')[mode]
            assert reason in result['budget']['stop_reason']
            after = get(CHAPTER)
            if mode in ('stop', 'reject'):
                assert result['applied'] and result['events'] == after['understanding']['events']
                assert result['pending_relations'] and not result['goal']['complete']
                assert after['manual_decisions'] == before['manual_decisions']
                client.post(path + '/cancel', json={}).raise_for_status()
            else:
                assert after == before
            assert get(CHAPTER) == after and get(CHAPTER + '/history') == history and len(receipts) == 3
            return

        if not ordinary:
            assert respond(dict(decision, amount=0)).status_code == 422
            assert respond(dict(decision, action='answer', amount=None, answer='继续')).status_code == 422
            if mode == 'stale':
                client.patch(CHAPTER, json=dict(raw_text='原文已变更。', source_identities=[], source_explanations=[],
                                               expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
                assert respond(decision).status_code == 409
                assert len(receipts) == 3 and not (get(CHAPTER)['understanding'] or {}).get('events')
                return
        if mode == 'partial':
            respond(dict(decision, amount=1)).raise_for_status()
            partial = get(path + '/result')['result']
            assert partial['pending']['increments'] == [dict(scope='task', resource='requests', amount=1)]
            assert partial['budget']['task']['remaining']['requests'] == 1 and len(receipts) == 3
            decision.update(question_id=partial['pending']['id'], amount=1)
        accepted = respond(decision).raise_for_status().json()['data']
        assert accepted['task_id'] == key
        wait_for(worker, lambda: get(path + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        result = get(path + '/result')['result']
        assert len(receipts) == (4 if ordinary else 5), result['budget']['stop_reason']
        assert result['events'] == get(CHAPTER)['understanding']['events']
        assert result['budget']['task']['used']['corrections'] == 1
        if not ordinary:
            original = missing_owner_ref(receipts[2]['request'])
            resumed = receipts[3]['request']['messages']
            assert original and missing_owner_ref(dict(messages=resumed[:-2])) == original
            history = get(CHAPTER + '/history')
            assert respond(decision).raise_for_status().json()['data'] == accepted
            assert get(CHAPTER + '/history') == history and len(receipts) == 5
            assert result['applied'] and result['goal']['complete']
            assert result['goal']['adopted_events'] == [[0, 8], [8, 22], [22, 34], [34, 46]]
            assert_handover(basis, [LocatedEvent.model_validate(e) for e in result['events']])
            task = result['budget']['task']
            assert task['limits']['requests'] == 5 and task['remaining']['requests'] == 0
            for scope in ('task', 'operation'):
                used = result['budget'][scope]['used']
                assert (used['requests'], used['tools'], used['corrections']) == (5, 4, 1)


def test_extension_constraints():
    need = dict(requests=1, input=100, output=100, tools=1, seconds=2, corrections=1)
    report = dict(task=dict(remaining=dict(need, tools=0, seconds=1.5, corrections=0), reserved={}),
                  operation=dict(remaining=need, reserved={}), max_input=200, max_output=200)
    assert extension_plan(report, need) == [
        dict(scope='task', resource=key, amount=1) for key in ('tools', 'seconds', 'corrections')]
    for constraint in ('permission', 'cost', 'identity_corrections'):
        assert not extension_plan(report, dict(need, **{constraint: 1}))


def test_operation_hard_limit_cannot_be_extended():
    from app.services.directing.task_budget import remaining_gaps
    from app.services.execution_limits import OPERATION_LIMITS

    need = dict(requests=2, input=100, output=100)
    operation = dict(remaining=dict(need, requests=1), reserved={}, limits=OPERATION_LIMITS.copy(),
                     settled=dict(requests=143))
    report = dict(task=dict(remaining=need, reserved={}), operation=operation, max_input=200, max_output=200)
    assert not extension_plan(report, need)
    grant = dict(scope='operation', resource='requests', amount=1)
    with pytest.raises(ValueError):
        remaining_gaps(dict(item=dict(increments=[grant]), increments=[grant]), report)
    assert operation['limits']['requests'] == 144
