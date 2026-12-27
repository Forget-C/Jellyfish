"""草稿划分附带结果独立核对，不因局部失败重发全章。"""
from hashlib import sha256
import json

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .shooting_baseline import DRAFT, stream_provider


@pytest.mark.parametrize('broken', ['clues', 'shooting_notes', 'absent', 'empty'])
def test_division_attachments(broken):
    assert not (BACKEND / '.env').exists()
    raw = '下雨。\n不许下雨。'
    scene = dict(title='雨', purpose='开场', excerpt='下雨。', clues=[])
    response = dict(scenes=[scene], source_notes=[dict(excerpt='不许下雨。', category='shooting')],
                    shooting_notes=[])
    if broken == 'absent':
        del response['shooting_notes']
    elif broken != 'empty':
        response['shooting_notes'].append(dict(text='不许下雨', source_numbers=[1], scene_numbers=[1],
                                                kind='conflict', conflict_excerpt='下雨。'))
        (scene if broken == 'clues' else response)[broken].append({'kind': 'invalid'})

    with workload(lambda _: json.dumps(response), provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        classes = [dict(id=str(i), start=a, end=b, excerpt=raw[a:b], category=category)
                   for i, (a, b, category) in enumerate([(0, 3, '剧情正文'), (4, 9, '拍摄要求')])]
        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=classes,
                                        expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        body = dict(stage='division', revision=0, scenes=[], source_version=sha256(raw.encode()).hexdigest())
        task = client.post(DRAFT, json=body).raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + task
        worker = launch()
        wait_for(worker, lambda: get(path + '/status')['status'] in {'succeeded', 'failed'})
        result = get(path + '/result')
        print(task, len(receipts), result['error'])
        assert len(receipts) == result['usage']['plan']['requests'] == 1
        assert result['status'] == 'succeeded'
        opened = get(DRAFT)
        candidate, = opened['candidates']
        source, = opened['source_notes']
        assert candidate['span'] == dict(start=0, end=3) and source['span'] == dict(start=4, end=9)
        issues = result['result'].get('attachment_issues', [])
        if broken == 'empty':
            assert not issues
        elif broken == 'absent':
            assert issues == [dict(field='shooting_notes', status='not_returned')]
        else:
            expected = dict(field=broken, status='failed')
            if broken == 'clues':
                expected['scene_number'] = 1
                assert candidate['id'] in opened['uncertain_scene_ids']
            assert issues == [expected]
            conflict, = opened['shooting_notes']
            assert conflict['conflict_span'] == candidate['span'] and conflict['choice'] == 'review'
            assert conflict['scene_ids'] == [candidate['id']] and conflict['source_note_ids'] == [source['id']]
        assert get(DRAFT) == opened and len(receipts) == 1
