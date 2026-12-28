"""独立验收两场选角、迟到定妆照与逐处采用。"""
from threading import Event
from uuid import uuid4

import httpx
import pytest

from tests.agent_validation.controlled import CHAPTER
from tests.agent_validation.test_admission import execute
from tests.agent_validation.test_script_batches import setup_script
from tests.agent_validation.test_shooting_factory import TEXT, Replies, observe
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.person_tracing import images, data, seed_templates
from tests.simplification_baseline import workload


def scene(position):
    person = position['participant_id']
    return dict(id=position['scene_id'], participants=[dict(id=person, object_id='extra', name='路人')],
                items=[dict(id=position['item_id'], kind='action', text='走过', participant_ids=[person])])


@pytest.mark.parametrize("enabled", [True, False])
def test_scene_look(receiver, enabled):
    endpoint, batches = receiver
    if not enabled:
        endpoint = {}
    arrived, release = Event(), Event()

    replies = Replies()
    analysis = []

    def delayed(receipts, case):
        text_provider = observe(analysis, replies)

        class Provider(images(receipts, case), text_provider):
            def do_POST(self):
                if self.path == '/v1/chat/completions':
                    text_provider.do_POST(self)
                    return
                if receipts:
                    arrived.set()
                    assert release.wait(15)
                super().do_POST()
        return Provider

    with workload(None, endpoint, endpoint, shared_images=True, provider_handler=delayed) as (client, database, receipts, launch):
        seed_templates(database)
        data(client.post('/api/v1/llm/models', json=dict(id='photo', name='gpt-image-1', category='image', provider_id='provider')))
        data(client.put('/api/v1/llm/model-settings', json=dict(default_image_model_id='photo')))
        actor, other, role, plan = [str(uuid4()) for _ in range(4)]
        entities = '/api/v1/studio/entities/'
        for key, name in [(actor, '甲'), (other, '乙')]:
            data(client.post(entities + 'actor', json=dict(id=key, project_id='project', name=name)))
        data(client.post(entities + 'character', json=dict(id=role, name='角色', description='短发',
                                                         project_id='project', default_actor_id=actor)))
        first, second = [dict(scene_id=str(uuid4()), participant_id=str(uuid4()), item_id=str(uuid4())) for _ in range(2)]
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        script = dict(objects=[dict(id='extra', name='路人', origin='manual')], scenes=[scene(first), scene(second)])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + plan
        save = dict(edit_token=str(uuid4()), name='合成', basis_version=chapter['basis_version'])

        def update(revision, **changes):
            return data(client.put(path, json=dict(save, revision=revision, **changes)))

        update(0)
        for n, target in enumerate([first, second], 1):
            update(n, scene_character=dict(target, character_id=role))
        cast = dict(first, character_id=role, scope='scene', inherit=False)
        update(3, local_cast=dict(cast, actor_id=actor))
        looks = entities + 'character/' + role + '/looks'
        look = data(client.post(looks + '/prepare', json=dict(request_id=str(uuid4()), name='造型甲')))
        assert not receipts
        jobs = looks + '/' + look['id'] + '/tasks'
        create = client.post(jobs, json=dict(request_id=str(uuid4()), model_id='photo', actual_actor_id=actor,
                                             view_angle='FRONT', references=[]))
        original = execute(client, worker, create)
        assert original['status'] == 'succeeded', original.get('error')
        file = original['outputs'][0]['file_id']
        source, = data(client.get(looks))[0]['images']
        assert source['file_id'] == file and len(receipts) == 1
        more = client.post(jobs, json=dict(request_id=str(uuid4()), model_id='photo', actual_actor_id=actor,
                                           supplement_sources=[dict(image_id=source['id'], actor_id=actor)],
                                           view_angle='LEFT', references=[dict(file_id=file, role='design')]))
        try:
            data(more)
            assert arrived.wait(10)
            update(4, local_cast=dict(cast, actor_id=other))
            update(5, local_cast=dict(second, character_id=role, scope='scene', inherit=False, actor_id=actor))
        finally:
            release.set()
        late = execute(client, worker, more)
        assert late['status'] == 'succeeded', late.get('error')
        with httpx.Client(base_url=client.base_url, trust_env=False) as reopened:
            history, = data(reopened.get(looks, params=dict(include_pending=True)))
            expected = {data(create)['task_id']: original, data(more)['task_id']: late}
            assert {r['task_id'] for r in history['tasks']} == expected.keys()
            for receipt in history['tasks']:
                task_id = receipt['task_id']
                recovered = data(reopened.get('/api/v1/film/tasks/' + task_id + '/result'))
                assert recovered['outputs'] == expected[task_id]['outputs']
                assert receipt['archived_file_id'] == recovered['outputs'][0]['file_id']
                assert receipt['delivery_status'] == 'published'
            members = {i['file_id']: i for i in history['images']}
            assert set(members) == {file, late['outputs'][0]['file_id']}
            image = members[late['outputs'][0]['file_id']]
            assert image['actual_actor']['id'] == actor

            def uses():
                return {u['participant_id']: u for obj in data(reopened.get(path))['production_objects'] for u in obj['uses']}

            before = uses()
            assert before[first['participant_id']]['scene_cast']['actor_id'] == other
            assert all(not u.get('look_photo') for u in before.values())
            photo = dict(character_id=role, look_id=look['id'], look_image_id=image['id'], file_id=image['file_id'],
                         purpose='private-scene-purpose', order=1)
            update(6, look_photo=dict(second, photo=photo))
            after = uses()
            assert after[first['participant_id']] == before[first['participant_id']]
            assert after[second['participant_id']]['look_photo'] == photo
    assert replies.paths == ['/v1/chat/completions'] and len(analysis) == 1
    assert [r[1] for r in receipts] == [[], [1]]
    assert not any(row[3] for row in receipts)
    if not enabled:
        assert not batches
        return
    spans = [s for b in batches for r in b.resource_spans for scope in r.scope_spans for s in scope.spans]
    jobs_by_id = {attributes([s], s.name)['task.id']: s for s in spans if s.name == 'task.execute'}
    for task, action, output in [(create, 'create', file), (more, 'append', image['file_id'])]:
        job = jobs_by_id[data(task)['task_id']]
        row = attributes([job], job.name)
        assert row['person.action'] == action and row['person.file_id'] == output
        assert row['person.actor_id'] == actor and row['person.look_id'] == look['id']
        assert any(s.span_id == job.parent_span_id and s.trace_id == job.trace_id for s in spans)
        if action == 'append':
            assert [v.string_value for v in row['person.references'].values] == ['design:' + file]
    choice, = [attributes([s], s.name) for s in spans if s.name.startswith('PUT ') and '/shooting-plans/' in s.name]
    assert choice['person.action'] == 'scene_look'
    for key, value in dict(second, plan_id=plan, character_id=role, look_id=look['id'], image_id=image['id'],
                           actor_id=actor, file_id=image['file_id']).items():
        assert choice['person.' + key] == value
    for batch in batches:
        for marker in (b'private-scene-purpose', save['edit_token'].encode(), b'base64,', b'iVBORw0KGgo', b'synthetic'):
            assert marker not in batch.SerializeToString()
