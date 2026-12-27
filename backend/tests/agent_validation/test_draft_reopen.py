"""同稿专项使用确实送达身份任务的项目线索。"""
from hashlib import sha256
import json
from uuid import uuid4

from tests.simplification_baseline import stop, workload
from .controlled import provider
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup


def test_draft_rechecks_project_clues():
    row = dict(name='林先生', unit=1, excerpt='林先生', reason='正在招手', attributes=dict(kind='person'))
    replies = [lookup(dict(name='林先生', project=True)), (json.dumps(dict(identities=[row])), 'stop')]
    with workload(iter(replies), provider_handler=provider) as (client, _, receipts, launch):
        def add_person(name):
            client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind='person', aliases=['林先生']))).raise_for_status()

        add_person('林渡')
        url = '/api/v1/studio/chapters/drafts/analysis/tasks'
        body = dict(project_id='project', raw_text='林先生正在招手。', draft_id=str(uuid4()),
                    scope='identity_reading', request_id=str(uuid4()))
        accepted = client.post(url, json=body)
        worker = launch()
        task = execute(client, worker, accepted)
        stop(worker)
        assert task['status'] == 'succeeded', task
        assert task['result']['identity_reading']['project_checks']
        assert len(receipts) == 2
        follow = dict(body, scope='classification', request_id=str(uuid4()),
                      previous_task_id=accepted.json()['data']['task_id'])
        note = dict(id='new', policy_version=2, text='新解释', excerpt='',
                    source_version=sha256(body['raw_text'].encode()).hexdigest())
        for change in (dict(chapter_id='chapter'), dict(source_explanations=[note]), dict(raw_text='林先生正在点头。')):
            assert client.post(url, json=follow | change).status_code == 409
        reopen = dict(body, request_id=str(uuid4()), suggestion='再查全文',
                      followup=dict(intent='revise', task_id=task['task_id']))
        refused = client.post(url, json=reopen)
        assert refused.status_code == 409 and '身份阶段已结束' in refused.text, refused.text
        original = client.post(url, json=follow).raise_for_status().json()['data']
        assert original['task_id'] != follow['previous_task_id'] and original['status'] == 'queued'
        add_person('林宁')
        replay = client.post(url, json=follow).raise_for_status().json()['data']
        assert replay['reused'] and replay['task_id'] == original['task_id']
        assert replay['status'] == 'queued'
        assert client.post(url, json=follow | dict(suggestion='另一项建议')).status_code == 409
        follow['request_id'] = str(uuid4())
        response = client.post(url, json=follow)
        assert response.status_code == 409 and '身份查证依据' in response.text, response.text
        assert len(receipts) == 2
