"""第三场只读获准的前场状态，实收与持久化分别核对。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


def test_plan_carry():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id='s'+key, story_time=time, participants=[dict(id='p'+key, name='林渡', object_id='lin')],
                       items=[dict(id=key, text=text, kind='action', participant_ids=['p'+key])])
                  for key, time, text in [('key', '晨', '林渡左手持钥匙。'), ('hurt', '午', '林渡受伤。'), ('door', '晚', '林渡开门。')]]
        scenes[0]['items'].append(dict(id='other', text='另一房间有烟。', kind='action'))
        script = dict(scenes=scenes, objects=[dict(id='lin', name='林渡', origin='manual')])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='开门', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(base, revision=0)))
        key = dict(source='key', target='door', participant='pdoor', subject='钥匙', need='script', explanation='')
        hurt = dict(key, source='hurt', subject='伤势', need='note', explanation='右手受伤')
        footage = dict(key, subject='衣袖', need='footage')
        look = dict(key, subject='伤妆', need='look')
        material = dict(key, subject='门口接景', need='material')

        def save(rows):
            return client.put(path, json=dict(base, revision=1, direction=dict(statement='', carry=rows)))

        for invalid in [dict(hurt, explanation=' '), dict(key, source='door'), dict(key, participant='pkey'), key]:
            assert save([key, invalid]).status_code == 422
        saved = data(save([key, hurt, footage, look, material]))
        assert data(client.get(path)) == saved and len(receipts) == 1
        shot = dict(item_ids=['door'], picture='左手开门', intent='避开伤处', technique='近景', sound='', duration=4)
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop')])
        replies.queue.append((json.dumps(dict(findings=[])), 'stop'))
        body = dict(edit_token=base['edit_token'], request_id=str(uuid4()), revision=2, storyboard=True, target='sdoor')
        task = execute(client, worker, client.post(path + '/direction-tasks', json=body))
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == 4
        feedback = receipts[-2]['request']['messages'][-1]['content']
        assert all(word in feedback for word in ['晨', '午', '左手持钥匙', '右手受伤', 'pdoor', '衣袖', '待选片', '待承接素材', '待造型'])
        assert '另一房间' not in str(receipts)
        assert data(client.get(path)) == saved
        print(task['task_id'], task['usage']['plan'])
