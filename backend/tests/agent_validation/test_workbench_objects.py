"""独立场次提取通过真实 Worker、回环提供方、候选与准备清单回读核实。"""
from io import BytesIO
import json

from PIL import Image

from .controlled import BACKEND, CHAPTER, provider, workload
from .test_admission import execute


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


def test_workbench_candidates():
    assert not (BACKEND / '.env').exists()
    text = '门前的阿同看着镜中少年与老年的自己，后院的阿同捧着镜子走来。'
    other = '次日下雪，镜子落地。'
    first = dict(kind='character', name='阿同', excerpt='门前的阿同看着镜中少年与老年的自己',
                 appearance_kind='age', appearance_name='少年')
    second = dict(first, appearance_name='老年')
    third = dict(kind='character', name='阿同', excerpt='后院的阿同')
    mirror = dict(kind='prop', name='镜子', excerpt='镜子')
    rows = [first, second, third, mirror]

    def answers():
        while True:
            content = json.dumps(dict(objects=rows))
            if receipts[-1]['request'].get('stream'):
                yield [({'content': content}, 'stop')], 'chunks'
            else:
                yield content, 'stop'

    with workload(answers(), provider_handler=provider, isolated_images=True) as (client, _, receipts, launch):
        data(client.patch(CHAPTER, json=dict(raw_text=text + other,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        base = '/api/v1/studio/projects/project/directing/chapters/chapter'
        version = data(client.get(base))['source_version']
        explanations = [
            dict(id='same', policy_version=2, source_version=version, excerpt='门前的阿同', text='镜中两种年龄'),
            dict(id='snow', policy_version=2, source_version=version, excerpt=other, text='次日取景',
                 start=len(text), end=len(text + other)),
        ]
        data(client.patch(CHAPTER, json=dict(source_explanations=explanations,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        scene = data(client.post(base + '/sequences', json=dict(title='门前', position=0, source_version=version,
                                                               span=dict(start=0, end=len(text)))))
        path = base + '/sequences/' + scene['id'] + '/objects'
        worker = launch()

        def run(key, endpoint=path):
            request = dict(request_id=key, model_id='model')
            accepted = client.post(endpoint + '/extractions/tasks', json=request)
            task = data(accepted)['task_id']
            outcome = execute(client, worker, accepted)
            print(task, outcome['usage'], len(receipts))
            assert outcome['status'] == 'succeeded', outcome['error']
            assert outcome['usage']['stages']['initial']['requests'] == 1
            assert outcome['usage']['plan']['requests'] == (len(receipts) if endpoint == path else 1)
            replay = data(client.post(endpoint + '/extractions/tasks', json=request))
            assert replay['reused'] and replay['task_id'] == task
            return endpoint + '/extractions/' + task

        run('first')
        assert len(receipts) == 1
        assert text in str(receipts[0]['request']) and other not in str(receipts[0]['request'])
        assert '镜中两种年龄' in str(receipts[0]['request']) and '次日取景' not in str(receipts[0]['request'])
        ready = data(client.get(path))
        assert len({item['id'] for item in ready['objects']}) == 4
        assert [item['description'] for item in ready['objects'][:2]] == ['少年', '老年']
        image = BytesIO()
        Image.new('RGB', (2, 2), 'white').save(image, format='PNG')
        file_id = data(client.post('/api/v1/studio/files/upload', data=dict(project_id='project'),
                                   files={'file': ('mirror.png', image.getvalue(), 'image/png')}))['id']
        props = '/api/v1/studio/entities/prop'
        data(client.post(props, json=dict(id='mirror', project_id='project', name='镜子')))
        data(client.post(props + '/mirror/images', json=dict(file_id=file_id, view_angle='FRONT', is_primary=True)))
        choice = path + '/' + ready['objects'][-1]['id']
        chosen = data(client.put(choice, json=dict(expected_revision=ready['revision'], asset_id='mirror')))
        assert chosen['objects'][-1]['image_file_id'] == file_id

        rows[:] = [second, first, mirror]
        discard = run('discard')
        assert data(client.get(path))['objects'] == chosen['objects']
        data(client.post(discard + '/discard'))
        assert not data(client.get(discard + '/candidate'))['candidate_available']
        assert data(client.get(path))['objects'] == chosen['objects'] and len(receipts) == 2

        adopt = run('adopt')
        preview = data(client.get(adopt + '/candidate'))
        assert preview['removed'][0]['excerpt'] == third['excerpt']
        assert preview['retained_choices'][0]['asset_id'] == 'mirror'
        command = dict(expected_revision=preview['revision'], preview_token=preview['preview_token'])
        receipt = data(client.post(adopt + '/apply', json=command))
        assert data(client.post(adopt + '/apply', json=command)) == receipt
        opened = data(client.get(path))
        assert opened['revision'] == receipt['revision']
        assert opened['objects'] == [chosen['objects'][i] for i in (1, 0, 3)]
        assert len(receipts) == 3

        another = data(client.post(base + '/sequences', json=dict(title='次日', position=1, source_version=version,
                                                                  span=dict(start=len(text), end=len(text + other)))))
        other_path = base + '/sequences/' + another['id'] + '/objects'
        rows[:] = [dict(mirror, asset_id='mirror')]
        run('other', other_path)
        obj, = data(client.get(other_path))['objects']
        assert obj['suggested_asset_id'] == 'mirror' and obj['image_file_id'] is None and obj['asset_id'] is None
        assert data(client.get(path))['objects'] == opened['objects'] and len(receipts) == 4
        assert '次日取景' in str(receipts[-1]['request']) and '镜中两种年龄' not in str(receipts[-1]['request'])


def test_workbench_scene_changed_before_dispatch():
    assert not (BACKEND / '.env').exists()
    with workload(iter([('{"objects":[]}', 'stop')]), provider_handler=provider) as (client, _, receipts, launch):
        text = '灯亮。门开。'
        data(client.patch(CHAPTER, json=dict(raw_text=text,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        base = '/api/v1/studio/projects/project/directing/chapters/chapter'
        scene = dict(title='门前', position=0, source_version=data(client.get(base))['source_version'],
                     span=dict(start=0, end=len(text)))
        created = data(client.post(base + '/sequences', json=scene))
        path = base + '/sequences/' + created['id']
        accepted = client.post(path + '/objects/extractions/tasks', json=dict(request_id='stale', model_id='model'))
        data(accepted)
        data(client.put(path, json=dict(scene, expected_version=created['version'], span=dict(start=0, end=3))))
        result = execute(client, launch(), accepted)
        assert result['status'] == 'failed' and '依据已变化' in result['error'], result
        assert not receipts and not data(client.get(path + '/objects'))['objects']
