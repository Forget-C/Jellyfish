"""章节画布里操作真实排队任务、等待、补漏与交付。"""
from io import BytesIO
import json
import subprocess
from functools import partial

from PIL import Image

from tests.simplification_baseline import stop

from .controlled import BACKEND, wait_for
from .shooting_baseline import stream_provider
from .storyboard_receipts import storyboard_workload
from .test_shooting_card_baseline import card_provider, data


def reply(request):
    inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
    if 'storyboard_draft' in inputs:
        return json.dumps(dict(issues=[]))
    source = inputs['script_text']
    if source.startswith('蓝帽'):
        return json.dumps(dict(
            missed_objects=[dict(id='umbrella', name='红伞', kind='prop', excerpt='红伞沾满雨滴。', importance='required')],
            shots=[dict(id='fall', excerpt='蓝帽落地。', object_ids=[inputs['objects'][0]['id']]),
                   dict(id='rain', excerpt='红伞沾满雨滴。', object_ids=['umbrella'])]))
    visible = dict(state='proposal', text=source, excerpt=source)
    return json.dumps(dict(shots=[dict(id='move', excerpt=source, visible_result=visible)]))


def main():
    front = BACKEND.parent / 'front'
    for root in (BACKEND, front):
        if any(f.name != '.env.example' for f in root.glob('.env*')):
            raise RuntimeError('Use a clean worktree')
    handler = partial(card_provider, gate=None)
    with storyboard_workload(False, provider_handler=handler) as (client, database, receipts, launch):
        output = database.parent
        worker = launch()
        command = ['node', 'tests/sceneDelivery.mjs', str(client.base_url), str(output), 'question']
        with subprocess.Popen(command, cwd=front) as ui:
            wait_for(ui, (output / 'waiting').exists)
            stop(worker)
            assert len(receipts) == 4
            (output / 'paused').touch()
            assert ui.wait(timeout=40) == 0
            assert len(receipts) == 4

    with storyboard_workload(reply, isolated_images=True, provider_handler=stream_provider) as (client, database, receipts, launch):
        image = BytesIO()
        Image.new('RGB', (2, 2), 'blue').save(image, format='PNG')
        file_id = data(client.post('/api/v1/studio/files/upload', data=dict(project_id='project'),
                                   files={'file': ('manual.png', image.getvalue(), 'image/png')}))['id']
        props = '/api/v1/studio/entities/prop'
        data(client.post(props, json=dict(id='manual', project_id='project', name='蓝帽')))
        data(client.post(props + '/manual/images', json=dict(file_id=file_id, view_angle='FRONT', is_primary=True)))
        output = database.parent
        with subprocess.Popen(['node', 'tests/sceneDelivery.mjs', str(client.base_url), str(output), file_id], cwd=front) as ui:
            wait_for(ui, (output / 'ready').exists)
            assert not receipts
            worker = launch()
            wait_for(ui, (output / "delivering").exists)
            assert len(receipts) == 13, len(receipts)
            (output / 'checked').touch()
            assert ui.wait(timeout=150) == 0
            assert worker.poll() is None
            assert len(receipts) == 13, len(receipts)


if __name__ == '__main__':
    main()
