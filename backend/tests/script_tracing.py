"""独立复验剧本转换、候选交付和正式采用。"""
import json
from uuid import uuid4

from tests.agent_validation.controlled import CHAPTER, provider
from tests.agent_validation.test_admission import execute
from tests.agent_validation.test_script_batches import setup_script, roster, plan
from tests.output_tracing import receiver, attributes  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, workload


def convert(receiver, raw, answers=(), *, decide=False):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    with workload(iter([roster(raw), *answers]), api_env=endpoint, worker_env=endpoint,
                  provider_handler=provider) as (client, _, receipts, launch):
        worker = launch()
        read, body = setup_script(client, worker, raw)
        assert len(receipts) == 1
        before = read()
        task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=body))
        assert task['status'] == 'succeeded' and read() == before
        result = task['result']
        assert not result['applied'] and len(receipts) == 1 + len(answers)
        saved = client.patch(CHAPTER, json=dict(expected_basis_version=before['basis_version'],
                                                structured_script=result['script_candidate']))
        original_id = task["task_id"]
        if decide:
            assert saved.status_code == 409 and read() == before
            wait, = result["script_waits"]
            assert wait["boundary_question"] and wait["excerpt"] == "门响。"
            body.update(request_id=str(uuid4()), boundary=dict(task_id=original_id, start=wait["start"], placement="continue"),
                        followup=dict(task_id=original_id, intent="reanalyze_with_new_budget"))
            task = execute(client, worker, client.post(CHAPTER + "/analysis/tasks", json=body))
            assert task["status"] == "succeeded" and len(receipts) == 1 + len(answers)
            saved = client.patch(CHAPTER, json=dict(expected_basis_version=before["basis_version"],
                                                    structured_script=task["result"]["script_candidate"]))
        saved.raise_for_status()
        script = read()['structured_script']
        assert script['conversion']['task_id'] == task['task_id']
    spans = [s for b in batches for r in b.resource_spans for scope in r.scope_spans for s in scope.spans]

    def for_task(task_id):
        return [s for s in spans if any(a.key == "task.id" and a.value.string_value == task_id for a in s.attributes)]

    saved_route = next(s.name for s in spans if s.name.startswith("PATCH "))
    assert attributes(for_task(task["task_id"]), saved_route)["http.response.status_code"] == 200
    if decide:
        assert attributes(for_task(original_id), saved_route)["http.response.status_code"] == 409
    observed = attributes(for_task(original_id), "task.execute")
    assert observed['output.adoption'] == 'not_applied'
    return script, [json.loads(r['request']['messages'][1]['content']) for r in receipts[1:]], observed


def test_existing_rules(receiver):
    script, requests, observed = convert(receiver, '场1 山顶\n动作：雪停。')
    assert not requests and script['scenes'][0]['items'][0]['text'] == '雪停。'
    assert observed['script.existing_rules']


def test_model_rules_and_direct_text(receiver):
    raw = '场1 山顶\n雪停。\n场2 独立情境 海边\n动作：潮涨。\n◆码头\n番;内容;长度\nB01;钟响;3秒\nB02;雨停;2秒'
    start = raw.index('◆')
    rule = dict(start=start, end=len(raw), title='◆', separator=';', note='※', indent=2,
                columns={'番': 'shot_number', '内容': 'action', '长度': 'duration'})
    script, requests, observed = convert(receiver, raw, [
        plan('雪停。'), (json.dumps(dict(parts=[], tables=[rule])), 'stop')])
    assert [r['raw_text'] for r in requests] == ['场1 山顶\n雪停。', raw[raw.index('场2') :]]
    assert [[i['text'] for i in s['items']] for s in script['scenes']] == [['雪停。'], ['潮涨。'], ['钟响', '雨停']]
    assert observed['script.model_rules'] and observed['script.direct']


def test_repair(receiver):
    raw = '场1 山顶\n动作：雪停。\n场2 独立情境 海边\n潮涨。\n钟响。\n天晴。'
    script, requests, observed = convert(receiver, raw, [plan('潮涨。', '天晴。'), plan('钟响。')])
    start = raw.index('钟响')
    assert requests[1]['raw_text'] == '钟响。' and requests[1]['feedback']['start'] == start
    item = script['scenes'][1]['items'][1]
    link, = [row for row in script['conversion']['links'] if row['target'] == item['id']]
    assert (link['start'], link['end'], link['excerpt']) == (start, start + 3, item['text'])
    assert observed['script.coverage_rejected'] and observed['script.repaired']


def test_boundary(receiver):
    raw = '场1 山顶\n动作：雪停。\n门响。\n场2 独立情境 海边\n潮涨。'
    part = dict(excerpt='门响。', kind='sound', boundary_question='需决定前场结束点')
    script, requests, observed = convert(receiver, raw, [
        (json.dumps(dict(parts=[part])), 'stop'), plan('潮涨。')], decide=True)
    assert len(requests) == 2
    assert script['scenes'][0]['items'][-1]['text'] == '门响。'
    assert observed['script.boundary_wait']
