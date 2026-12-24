"""通过公开任务 SSE 检查同一成员的项目读权在连接期间发生变化。"""

import pytest

from app.api.permissions import get_permission_policy
from app.core.permissions import ProjectAccess
from tests.test_chapter_one_shot_tasks import chapter_task_client, task_subscription
from tests.test_task_admission import Policy


@pytest.mark.asyncio
async def test_event_cursor_cannot_restore_project_access(chapter_task_client):
    client, _ = chapter_task_client
    app = client._transport.app
    policy = Policy()
    app.dependency_overrides[get_permission_policy] = lambda: policy
    accepted = await client.post('/api/v1/text/simplification/tasks', json={
        'chapter_id': 'chapter', 'request_id': 'observe', 'script_text': '私人内容。',
    })
    assert accepted.status_code == 201, accepted.text
    task = '/api/v1/film/tasks/' + accepted.json()['data']['task_id']
    async with task_subscription(app, task + '/events') as (read, seen):
        assert (await read())['payload']['status'] == 'queued'
        policy.level = ProjectAccess.NONE
        assert await read() is None
        assert seen == [1]
    denied = await client.get(task + '/events', headers={'Last-Event-ID': '1'})
    assert denied.status_code == 404
    policy.level = ProjectAccess.READ
    assert (await client.get(task + '/status')).json()['data']['status'] == 'queued'
    async with task_subscription(app, task + '/events', after=0) as (read, _):
        assert (await read())['cursor'] == 1
