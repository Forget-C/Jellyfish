"""人物图片任务独立观测验收。"""
from base64 import b64decode, b64encode
from http.server import BaseHTTPRequestHandler
from io import BytesIO
import json
from uuid import uuid4

import httpx
import pytest

from PIL import Image

from tests.agent_validation.test_admission import execute
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import workload


def images(receipts, _case, *, expected_prompt='private-marker'):
    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers['Content-Length']))
            request = json.loads(body)
            receipts.append((self.path, reference_colors(request), request['prompt'] == expected_prompt,
                             b'_traceparent' in body))
            image = BytesIO()
            Image.new('RGB', (16, 16), (len(receipts), 0, 0)).save(image, 'PNG')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps(dict(data=[dict(b64_json=b64encode(image.getvalue()).decode())])).encode())

    return Provider


def reference_colors(request):
    colors = []
    for ref in request.get('images', []):
        with Image.open(BytesIO(b64decode(ref['image_url'].split(',')[1]))) as image:
            colors.append(image.getpixel((0, 0))[0])
    return colors


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


TASKS = '/api/v1/studio/generation-tasks'


def seed_templates(database):
    import asyncio
    from sqlalchemy.ext.asyncio import create_async_engine
    from app.scripts.seed_system_data import _execute_seed

    async def seed():
        engine = create_async_engine(f"sqlite+aiosqlite:///{database}")
        try:
            async with engine.begin() as connection:
                await _execute_seed(connection, dry_run=False)
        finally:
            await engine.dispose()

    asyncio.run(seed())


@pytest.mark.parametrize('enabled', [True, False])
def test_person_images(receiver, enabled):
    endpoint, batches = receiver
    if not enabled:
        endpoint = {}
    with workload(None, endpoint, endpoint, shared_images=True, provider_handler=images) as (client, database, receipts, launch):
        seed_templates(database)
        data(client.post('/api/v1/llm/models', json=dict(id='photo', name='gpt-image-1', category='image', provider_id='provider')))
        data(client.put('/api/v1/llm/model-settings', json=dict(default_image_model_id='photo')))
        accepted = client.post(TASKS + '/projects/project/appearance-candidates', json=dict(appearance='private-marker'))
        candidate = data(accepted)
        assert not receipts
        worker = launch()
        result = execute(client, worker, accepted)
        assert result['status'] == 'succeeded', result.get('error')
        assert len(receipts) == 1 and receipts[0][2]
        with httpx.Client(base_url=client.base_url, trust_env=False) as reopened:
            rounds = data(reopened.get(TASKS + '/appearance-candidates/' + candidate['creation_id'] + '/rounds?project_id=project'))
            recovered = data(reopened.get('/api/v1/film/tasks/' + rounds[0]['task_ids'][0] + '/result'))
            assert recovered['outputs'] == result['outputs'] and '_traceparent' not in str(recovered)
        assert rounds == [dict(batch_id=candidate['batch_id'], task_ids=[candidate['task_id']])]
        actors = '/api/v1/studio/entities/actor'
        assert not data(client.get(actors + '?project_id=project'))['items']
        photo = result['outputs'][0]['file_id']
        actor = str(uuid4())
        data(client.post(actors + '/image-source', json=dict(id=actor, project_id='project', name='合成甲',
                                                             images=[dict(file_id=photo, view_angle='FRONT')])))
        profile = actors + '/' + actor + '/images'
        member, = data(client.get(profile))['items']
        assert member['file_id'] == photo and len(receipts) == 1
        more = client.post(TASKS + '/actor-portraits/' + actor + '?project_id=project',
                           json=dict(appearance='private-marker', source_actor_id=actor, views=['LEFT']))
        supplement = data(more)
        extra = execute(client, worker, more)
        assert extra['status'] == 'succeeded', extra.get('error')
        assert {item['file_id'] for item in data(client.get(profile))['items']} == {photo, extra['outputs'][0]['file_id']}
        assert len(receipts) == 2
        roles = '/api/v1/studio/entities/character'
        role = str(uuid4())
        data(client.post(roles, json=dict(id=role, name='角色', description='短发', project_id='project', default_actor_id=actor)))
        looks = roles + '/' + role + '/looks'
        look = data(client.post(looks + '/prepare', json=dict(request_id=str(uuid4()), name='造型甲')))
        path = looks + '/' + look['id']
        generation = client.post(path + '/tasks', json=dict(request_id=str(uuid4()), view_angle='FRONT',
                                                            actual_actor_id=actor, model_id='photo', references=[]))
        creation = data(generation)
        made = execute(client, worker, generation)
        assert made['status'] == 'succeeded', made.get('error')
        original, = data(client.get(looks))[0]['images']
        assert original['file_id'] == made['outputs'][0]['file_id'] and original['actual_actor']['id'] == actor
        edit = client.post(path + '/tasks', json=dict(request_id=str(uuid4()), view_angle='FRONT', mode='edit',
                            look_image_id=original['id'], edit_instruction='银发', preserve_instruction='衣服',
                            actual_actor_id=actor, model_id='photo'))
        modification = data(edit)
        edited = execute(client, worker, edit)
        assert edited['status'] == 'succeeded', edited.get('error')
        assert len(receipts) == 4 and receipts[-1][0] == '/v1/images/edits'
        assert receipts[-1][1] == [3]
        changed, = [i for i in data(client.get(looks))[0]['images'] if i['id'] != original['id']]
        assert changed['file_id'] == edited['outputs'][0]['file_id'] and not changed['is_primary']
        data(client.put(path + '/images/' + changed['id'] + '/selection/primary',
                        json=dict(expected_angle='FRONT', expected_image_id=original['id'])))
        selected, = data(client.get(looks))
        primary, = [i for i in selected['images'] if i['is_primary']]
        assert primary['id'] == changed['id']
        derived = data(client.post(path + '/derive', json=dict(request_id=str(uuid4()), name='衍生',
                            images=[dict(image_id=changed['id'], actor_id=actor, file_id=changed['file_id'])])))
        assert derived['images'][0]['file_id'] == changed['file_id']
        assert derived['images'][0]['id'] != changed['id'] and len(receipts) == 4
        other = str(uuid4())
        data(client.post(actors, json=dict(id=other, project_id='project', name='合成乙')))
        new_photo = BytesIO()
        Image.new('RGB', (16, 16), (42, 0, 0)).save(new_photo, 'PNG')
        file = data(client.post('/api/v1/studio/files/upload', data=dict(project_id='project'),
                                files={'file': ('new.png', new_photo.getvalue(), 'image/png')}))
        portrait = data(client.post(actors + '/' + other + '/images', json=dict(file_id=file['id'])))
        data(client.put(roles + '/' + role + '/default-actor', json=dict(actor_id=other, expected_actor_id=actor)))
        source, = [row for row in data(client.get(looks)) if row['id'] == look['id']]
        remake = data(client.post(path + '/derive', json=dict(request_id=str(uuid4()), name='重制', images=[],
                                                              expected_source=source, remake_actor_id=other)))
        assert not remake['images'] and len(receipts) == 4
        redo = client.post(looks + '/' + remake['id'] + '/tasks', json=dict(request_id=str(uuid4()), model_id='photo',
            view_angle='FRONT', actual_actor_id=other, references=[
                dict(file_id=portrait['file_id'], role='identity', source_kind='actor', source_id=other,
                     source_image_id=portrait['id']), dict(file_id=changed['file_id'], role='design')]))
        recast = data(redo)
        remade = execute(client, worker, redo)
        assert remade['status'] == 'succeeded', remade.get('error')
        assert receipts[-1][1] == [42, 4]
        assert len(receipts) == 5
        final = {row['id']: row['images'] for row in data(client.get(looks))}
        assert final[remake['id']][0]['actual_actor']['id'] == other
        assert final[remake['id']][0]['file_id'] == remade['outputs'][0]['file_id']
        assert final[derived['id']][0]['actual_actor']['id'] == actor
        assert not any(row[3] for row in receipts)
    if not enabled:
        assert not batches
        return
    spans = [s for b in batches for r in b.resource_spans for scope in r.scope_spans for s in scope.spans]
    for receipt, target in [(candidate, 'appearance_candidate'), (supplement, 'actor_portrait')]:
        job, = [s for s in spans if s.name == 'task.execute' and attributes([s], s.name)['task.id'] == receipt['task_id']]
        api, = [s for s in spans if s.span_id == job.parent_span_id and s.trace_id == job.trace_id]
        assert attributes([api], api.name)['person.batch_id'] == receipt['batch_id']
        assert attributes([job], job.name)['person.target'] == target
    saved, = [s for s in spans if s.name.endswith('/image-source')]
    assert attributes([saved], saved.name)['person.actor_id'] == actor
    assert attributes([saved], saved.name)['person.file_id'] == photo
    jobs = {attributes([s], s.name)['task.id']: attributes([s], s.name) for s in spans if s.name == 'task.execute'}
    assert jobs[creation['task_id']]['person.action'] == 'create'
    assert jobs[modification['task_id']]['person.action'] == 'edit'
    assert jobs[modification['task_id']]['person.source_image_id'] == original['id']
    assert jobs[supplement['task_id']]['person.actor_id'] == actor
    assert jobs[modification['task_id']]['person.references'].values[0].string_value == 'design:' + original['file_id']
    assert jobs[candidate['task_id']]['person.file_id'] == photo
    choices = [attributes([s], s.name) for s in spans if '/selection/' in s.name or s.name.endswith('/derive')]
    assert any(row['person.action'] == 'primary' and row['person.image_id'] == changed['id'] for row in choices)
    assert any(row['person.action'] == 'derive' and row['person.look_id'] == derived['id'] for row in choices)
    redo_job = jobs[recast['task_id']]
    assert redo_job['person.action'] == 'remake'
    assert redo_job['person.actor_id'] == other and redo_job['person.look_id'] == remake['id']
    assert [v.string_value for v in redo_job['person.references'].values] == [
        'identity:' + portrait['file_id'], 'design:' + changed['file_id']]
    for batch in batches:
        for marker in (b'private-marker', b'base64,', b'iVBORw0KGgo', b'synthetic'):
            assert marker not in batch.SerializeToString()


def test_candidate_primary(receiver):
    endpoint, batches = receiver
    expected = {}
    with workload(None, endpoint, endpoint, shared_images=True, provider_handler=images) as (client, database, receipts, launch):
        seed_templates(database)
        data(client.post('/api/v1/llm/models', json=dict(id='photo', name='gpt-image-1', category='image', provider_id='provider')))
        data(client.put('/api/v1/llm/model-settings', json=dict(default_image_model_id='photo')))
        worker = launch()
        actors = '/api/v1/studio/entities/actor'
        for explicit in (False, True):
            photos = []
            for angle in ('FRONT', 'LEFT'):
                accepted = client.post(TASKS + '/projects/project/appearance-candidates', json=dict(appearance='private-marker'))
                result = execute(client, worker, accepted)
                photos.append(dict(file_id=result['outputs'][0]['file_id'], view_angle=angle))
            actor = str(uuid4())
            body = dict(id=actor, project_id='project', name='合成' + ('乙' if explicit else '甲'), images=photos)
            if explicit:
                body['primary_file_id'] = photos[1]['file_id']
            data(client.post(actors + '/image-source', json=body))
            primary, = [i for i in data(client.get(actors + '/' + actor + '/images'))['items'] if i['is_primary']]
            assert primary['file_id'] == photos[int(explicit)]['file_id']
            expected[actor] = primary['file_id']
        assert len(receipts) == 4
    saved = [attributes([s], s.name) for b in batches for r in b.resource_spans
             for scope in r.scope_spans for s in scope.spans if s.name.endswith('/image-source')]
    assert {row['person.actor_id']: row.get('person.file_id') for row in saved} == expected
