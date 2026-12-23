"""公开任务用实际分类和身份，核对错位参与者与独立采用。"""
from hashlib import sha256
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


def test_action_requires_current_source_identity_and_exact_mention():
    assert not (BACKEND / '.env').exists()
    raw = '林渡看向周宁。'
    note = dict(id='intent', text='二人此前不相识', policy_version=2, source_version=sha256(raw.encode()).hexdigest())
    replies = [(json.dumps(value), 'stop') for value in (
        dict(classifications=[dict(excerpt=raw, category='剧情正文')]),
        dict(identities=[dict(unit=1, name=name, excerpt=name, reason='直接出现', attributes=dict(kind='person'))
                         for name in ('林渡', '周宁')]))]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_explanations=[note],
                                        expected_basis_version=read()['basis_version'])).raise_for_status()
        followup = {}

        def submit(scope):
            return client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read()['basis_version'], **followup))

        assert submit('story_facts').status_code == 422
        assert not receipts
        worker = launch()

        def analyze(scope):
            task = execute(client, worker, submit(scope))
            followup['followup'] = dict(task_id=task['task_id'], intent='reanalyze_with_new_budget')
            return task

        assert analyze('classification')['status'] == 'succeeded'
        assert submit('story_facts').status_code == 422
        roster = analyze('identity_reading')['result']['identity_reading']['identities']
        first, second = [item['id'] for item in roster]
        event = dict(start=0, excerpt=raw, action='看向', nature='实际发生', layer='现实',
                     story_time='待定', audience='可见', participants=[
                         dict(start=0, excerpt='林渡', identity_id=first, role='主体'),
                         dict(start=4, excerpt='周宁', identity_id=second, role='客体')])
        replies.append((json.dumps(dict(events=[event])), 'stop'))
        task = analyze('story_facts')
        assert task['status'] == 'succeeded', task
        assert task['result']['adopted_events'] == [[0, 7]]
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert payload['explanations'][0]['text'] == note['text']
        current = read()['understanding']
        assert current['events'][0]['participants'][0]['identity_id'] == first
        event['participants'][0]['identity_id'] = second
        replies.append((json.dumps(dict(events=[event])), 'stop'))
        assert analyze('story_facts')['status'] == 'failed'
        assert read()['understanding'] == current
