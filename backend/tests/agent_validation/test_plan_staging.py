"""B-07。正式剧本人物、镜头持物与剧情事实分开核对。"""
import json
import os
from io import BytesIO
from time import monotonic
from uuid import uuid4

from PIL import Image

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import BACKEND
from .storyboard_receipts import storyboard_workload
from .controlled import CHAPTER
from .test_admission import execute, MODEL
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, data, observe, lookup


def test_plan_staging():
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with storyboard_workload(replies, provider_handler=observe, isolated_images=True, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        people = [('left', '林渡', 'lin'), ('right', '林渡', 'lin'), ('old', '阿旧', 'jiu'), ('owner', '工程师', 'eng')]
        scene = dict(id='room', participants=[dict(id=k, name=n, object_id=o) for k, n, o in people], items=[
            dict(id='watch', kind='action', text='林渡递表，另一位林渡接住观看。', participant_ids=['left', 'right']),
            dict(id='glasses', kind='action', text='林渡将工程师的眼镜转交阿旧，阿旧误以为是林渡的。',
                 participant_ids=['left', 'old', 'owner'], participation=dict(owner=dict(modes=['mentioned'])))])
        script = dict(scenes=[scene], objects=[dict(id=o, name=n, origin='manual') for _, n, o in people[1:]])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=script)))
        path = CHAPTER + '/shooting-plans/' + str(uuid4())
        base = dict(edit_token=str(uuid4()), name='递接', basis_version=chapter['basis_version'])
        data(client.put(path, json=dict(base, revision=0)))
        chapter = read()
        shots = []
        left = dict(participant_id='left', alias='青年', interval='开场至第三秒', position='桌左', gaze='桌右',
                    holding='右手持表', action='递出')
        right = dict(participant_id='right', alias='老年', interval='第二秒入画', position='桌右', gaze='表盘',
                     holding='空手', action='伸手')

        def save(phase, players, item='watch', **extra):
            shot = dict(id=str(uuid4()), item_ids=[item], intent='交代流向', original_number=None, limit_seconds=None, picture=phase, sound='', duration=4, technique='近景',
                        staging=dict(phase=phase, continuity='保持桌边站位', players=players, **extra))
            saved = data(client.put(path, json=dict(base, revision=data(client.get(path))["revision"], add_shot=shot)))
            shots.append(shot)
            assert saved == data(client.get(path))
            assert saved['shots'] == shots

        save('递表', [left, right])
        transfer = dict(prop='怀表', giver='left', receiver='right', from_hand='右手', to_hand='左手', moment='第二秒')
        held = dict(right, holding='左手持表', action='握住')
        save('接住', [dict(left, holding='空手', action='松开'), held], transfer=transfer)
        save('观看', [dict(held, action='看表')])
        save('眼镜转交', [dict(left, holding='右手松开眼镜', action='转交'),
                         dict(right, participant_id='old', alias='阿旧', gaze='眼镜', action='接过',
                              holding='左手持镜', belief='误以为是林渡的')], item='glasses',
             ownership='工程师所有', audience='只看到转交', transfer=dict(transfer, prop='眼镜', receiver='old'))
        for invalid in [shots[1]['staging'], dict(players=[left, left]),
                        dict(players=[dict(left, participant_id='owner')]),
                        dict(players=[dict(left, participant_id='unknown')]),
                        dict(players=[left], transfer=transfer),
                        dict(players=[left], transfer=dict(transfer, receiver='left'))]:
            candidate = dict(shots[0], id=str(uuid4()), staging=invalid)
            if invalid.get('players', [{}])[0].get('participant_id') == 'owner':
                candidate['item_ids'] = ['glasses']
            response = client.put(path, json=dict(base, revision=5, add_shot=candidate))
            assert response.status_code == 422, response.text
        assert data(client.get(path))['shots'] == shots
        edit = dict(shots[1], technique='推近')
        del edit['staging']
        data(client.put(path, json=dict(base, revision=5, edit_shot=edit)))
        shots[1]['technique'] = '推近'
        assert data(client.get(path))['shots'] == shots
        assert read() == chapter
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']

        image = BytesIO()
        Image.new('RGB', (2, 2), 'black').save(image, format='PNG')
        files = '/api/v1/studio/files/'
        file_id = data(client.post(files + 'upload', data=dict(project_id='project'),
                                   files={'file': ('front.png', image.getvalue(), 'image/png')}))['id']
        ref = dict(file_id=file_id, purpose='体态', source='shot', object_id='script:lin')
        save('同图两用', [dict(left, reference=ref), dict(right, reference=dict(ref, purpose='接表手势'))])
        assert [(row['participant_id'], row['purpose']) for row in
                data(client.get(files + file_id))['plan_locations']] == [('left', '体态'), ('right', '接表手势')]
        assert client.delete(files + file_id).status_code == 409

        def edit_refs(a, b):
            latest = data(client.get(path))
            change = dict(shots[-1], staging=dict(players=[dict(left, reference=a), dict(right, reference=b)]))
            return client.put(path, json=dict(base, revision=latest['revision'], edit_shot=change))

        for bad, code in [(dict(ref, object_id='script:eng'), 422), (dict(ref, source='scene'), 422),
                          (dict(ref, file_id='missing'), 409), (dict(ref, purpose='  '), 422)]:
            assert edit_refs(bad, ref).status_code == code
        data(edit_refs('none', ref))
        remaining, = data(client.get(files + file_id))['plan_locations']
        assert remaining['participant_id'] == 'right' and remaining['shot_id'] == shots[-1]['id']
        assert data(client.get(path + "/discard-preview"))["plan"]["references"] == [remaining]
        assert client.delete(files + file_id).status_code == 409
        data(edit_refs('none', 'review'))
        assert not data(client.get(files + file_id))['plan_locations']
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']

        def scene_reference(file):
            design = dict(scene_id='room', object_id='script:lin', purposes=['subject'], members=[], relations=[],
                          reference_file_id=file, reference_note='体态')
            data(client.put(path, json=dict(base, revision=data(client.get(path))['revision'], object_design=design)))

        scene_reference(file_id)
        selected = dict(ref, source='scene')
        data(edit_refs('none', selected))
        image = BytesIO()
        Image.new('RGB', (2, 2), 'white').save(image, format='PNG')
        other = data(client.post(files + 'upload', data=dict(project_id='project'),
                                 files={'file': ('front.png', image.getvalue(), 'image/png')}))['id']
        scene_reference(other)
        players = data(client.get(path))['shots'][-1]['staging']['players']
        assert [p['reference'] for p in players] == ['none', selected]
        data(edit_refs(dict(ref, file_id=other), selected))
        assert len(data(client.get(files + other))['plan_locations']) == 2
        assert len(data(client.get(path + '/discard-preview'))['plan']['references']) == 3
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']

        jump = dict(id=str(uuid4()), action='翻窗', start_seconds=2, end_seconds=3, performer='替身甲',
                    reference=dict(ref, purpose='翻窗背影'))
        def actions(spans):
            latest = data(client.get(path))
            a, b = latest['shots'][-1]['staging']['players']
            change = dict(shots[-1], staging=dict(players=[dict(a, spans=spans), b]))
            return client.put(path, json=dict(base, revision=latest['revision'], edit_shot=change))

        ordered_jump = dict(jump, reference=dict(ref, input_order=3))
        duplicate = dict(jump, id=str(uuid4()), start_seconds=0, end_seconds=1,
                         reference=ordered_jump['reference'])
        assert actions([duplicate, ordered_jump]).status_code == 422
        data(actions([jump]))
        assert data(client.get(path))['shots'][-1]['staging']['players'][0]['spans'] == [jump]
        assert [(row.get('span_id'), row['purpose']) for row in data(client.get(files + file_id))['plan_locations']] == [
            (jump['id'], '翻窗背影'), (None, '体态')]
        lead = dict(id=str(uuid4()), action='递出', start_seconds=0, end_seconds=2)
        end = dict(id=str(uuid4()), action='落地', start_seconds=3, end_seconds=4, reference='none')
        for invalid in [dict(jump, start_seconds=1), dict(jump, id=end['id']), dict(jump, end_seconds=2),
                        dict(jump, action=' '), dict(jump, reference=selected)]:
            assert actions([lead, invalid, end]).status_code == 422
        assert actions([dict(jump, end_seconds=5)]).status_code == 422
        assert actions([dict(jump, reference=dict(ref, file_id='missing'))]).status_code == 409
        for value, count in [(dict(ref, file_id=other), 3), ('none', 2), (None, 2)]:
            span = dict(jump, reference=value)
            if value is None:
                del span['reference']
            data(actions([lead, span, end]))
            check = data(client.get(path))
            current, sibling = check['shots'][-1]['staging']['players']
            assert current['spans'] == [lead, span, end]
            assert current['reference']['file_id'] == other and sibling['reference'] == selected
            assert check['object_designs'][0]['reference_file_id'] == other
            assert len(data(client.get(files + other))['plan_locations']) == count
            assert len(data(client.get(files + file_id))['plan_locations']) == 1
            assert client.delete(files + file_id).status_code == 409
        ordered = [dict(ref, purpose='主体', input_order=2), dict(selected, input_order=1)]
        data(edit_refs(*ordered))
        players = data(client.get(path))['shots'][-1]['staging']['players']
        assert [(p['participant_id'], p['reference']) for p in players] == list(zip(['left', 'right'], ordered))
        for order in [0, -1, 1.5, True, 1]:
            assert edit_refs(dict(ordered[0], input_order=order), ordered[1]).status_code == 422
        assert data(client.get(path))['shots'][-1]['staging']['players'] == players
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']

        assert actions([dict(jump, reference=dict(ref, input_order=1))]).status_code == 422
        data(actions([ordered_jump]))
        assert data(client.get(path))['shots'][-1]['staging']['players'][0]['spans'] == [ordered_jump]

        # 列表倒置且同名，显示号随之交换。业务顺序、身份和原件仍应一致。
        reversed_players = [dict(players[1], alias='林渡'), dict(players[0], alias='林渡')]
        change = dict(shots[-1], staging=dict(players=reversed_players), sound='工程师在门外')
        data(client.put(path, json=dict(base, revision=data(client.get(path))['revision'], edit_shot=change)))
        assert data(client.get(path))['shots'][-1]['staging']['players'] == reversed_players
        data(edit_refs('review', ordered[1]))
        assert edit_refs(dict(ordered[0], file_id='missing'), ordered[1]).status_code == 409
        assert edit_refs(dict(ordered[0], display_code='图1'), ordered[1]).status_code == 422
        assert [p['reference'] for p in data(client.get(path))['shots'][-1]['staging']['players']] == [
            'review', ordered[1]]
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']

        data(edit_refs(*ordered))
        key = shots[-1]['id']
        still = dict(shot_id=key, approach_id=key, position=dict(position_id='portrait', purpose='image',
                                                                 intent='双人合照', start='', end='', handoff=''))
        latest = data(client.put(path, json=dict(base, revision=data(client.get(path))['revision'], plan_still=still)))
        refs = [dict(participant_id='right', **selected), dict(ref, participant_id='left', purpose='主体')]
        prompt = dict(shot_id=key, approach_id=key, position_id='portrait', purpose='image',
                      text='林渡与林渡，工程师只被提及', references=refs)
        request = dict(base, revision=latest['revision'], write_prompt=prompt)
        saved = data(client.put(path, json=request))
        assert data(client.put(path, json=request)) == data(client.get(path)) == saved
        assert saved['position_prompts'][0]['references'] == refs
        for bad in [refs[0], dict(refs[1], participant_id='owner'), dict(refs[1], file_id=other),
                    dict(refs[1], purpose='首帧'), dict(refs[1], source='scene'), dict(refs[1], span_id=jump['id'])]:
            change = dict(prompt, text='图1', references=[refs[0], bad])
            rejected = client.put(path, json=dict(base, revision=saved['revision'], write_prompt=change))
            assert rejected.status_code == 422 and '第2项' in rejected.json()['message'], rejected.text
            assert saved == data(client.get(path))
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']
        reordered = dict(shots[-1], staging=dict(players=reversed_players))
        updated = data(client.put(path, json=dict(base, revision=saved['revision'], edit_shot=reordered)))
        assert updated['position_prompts'] == saved['position_prompts']
        rewritten = dict(prompt, text='图1与图2，桌边双人合照')
        updated = data(client.put(path, json=dict(base, revision=updated['revision'], write_prompt=rewritten)))
        assert updated == data(client.get(path))
        assert updated['position_prompts'][0]['references'] == refs
        assert len(receipts) == 1 and replies.paths == ['/v1/chat/completions']

        def propose(request):
            evidence = json.loads(request['messages'][-1]['content'])
            codes = [row['code'] for row in evidence['storyboard']['writing']['references']]
            return json.dumps(dict(text='双人合照，桌左青年', codes=codes, check='静态近景，人物位置不变'))

        replies.queue.extend([(lookup, 'tool_calls'), (propose, 'stop')])
        body = dict(edit_token=base['edit_token'], request_id=str(uuid4()), revision=updated['revision'],
                    storyboard=True, target=key, writing=rewritten, suggestion='突出青年')
        url = path + '/direction-tasks'
        task = execute(client, worker, client.post(url, json=body))
        assert task['status'] == 'succeeded', task
        assert task['result']['writing'] == dict(rewritten, text='双人合照，桌左青年')
        assert data(client.get(path)) == updated
        assert len(receipts) == 3 and task['usage']['plan']['tools'] == 1
        actual = json.dumps(receipts[-1]['request'], ensure_ascii=False)
        assert all(text in actual for text in ['突出青年', rewritten['text'], '双人合照', '桌左', '桌右'])
        assert all(text not in actual for text in ['眼镜转交', '工程师', *[r['file_id'] for r in refs]])

        previous = [r['code'] for r in json.loads(receipts[-1]['request']['messages'][-1]['content'])['storyboard']['writing']['references']]
        for transform in (lambda codes: previous, lambda codes: codes[::-1], lambda codes: [codes[0]] * 2,
                          lambda codes: [codes[0], 'unknown'], lambda codes: codes + ['outside']):
            def invalid(request):
                reply = json.loads(propose(request))
                return json.dumps(dict(reply, codes=transform(reply['codes'])))

            replies.queue.extend([(lookup, 'tool_calls'), (invalid, 'stop')])
            denied = execute(client, worker, client.post(url, json=dict(body, request_id=str(uuid4()))))
            assert denied['status'] == 'failed' and not denied.get('result') and '代号' in denied['error'], denied
            assert data(client.get(path)) == updated
        for change, issue in ((dict(text='  '), '正文不能为空'), (dict(extra=[]), '核对说明和代号列表')):
            def malformed(request):
                return json.dumps(dict(json.loads(propose(request)), **change))

            replies.queue.extend([(lookup, 'tool_calls'), (malformed, 'stop')])
            denied = execute(client, worker, client.post(url, json=dict(body, request_id=str(uuid4()))))
            assert denied['status'] == 'failed' and not denied.get('result') and issue in denied['error'], denied
            assert sum(stage['requests'] for stage in denied['usage']['stages'].values()) == 2
            assert denied['usage']['plan']['requests'] == len(receipts) - 1
            assert data(client.get(path)) == updated
        assert replies.paths == ['/v1/chat/completions'] * 17

        review = dict(body, request_id=str(uuid4()), prompt_review=[rewritten])
        review.pop('writing')
        review.pop('suggestion')
        for bad in [dict(writing=rewritten), dict(prompt_review=[rewritten, rewritten]),
                    dict(prompt_review=[]), dict(prompt_review=[dict(rewritten, text='  ')])]:
            assert client.post(url, json={**review, **bad}).status_code == 422
        finding = dict(position=rewritten['position_id'], category='设计冲突', layer='引用',
                       location='图2', evidence='图2为桌左人物', impact='左右身份颠倒', reference=2)
        other = [dict(position='portrait', category=category, layer=layer, location=where,
                      evidence=basis, impact=impact) for category, layer, where, basis, impact in [
            ('等待素材', '规划', '前景', '道具图未到', '等待补充'),
            ('可选建议', '专业', '侧光', '脸部较暗', '补光可改善辨识'),
            ('设计冲突', '镜头', '站位', '被遮挡', '不能看清手表'),
            ('设计冲突', '剧本', '递表时', '接表人未出现', '动作缺依据')]]
        replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(findings=[finding, *other])), 'stop')])
        task = execute(client, worker, client.post(url, json=review))
        assert task['status'] == 'succeeded', task
        assert task['result']['prompt_review'] == [dict(finding, source=refs[1]), *other]
        assert not task['result'].get('writing')
        assert data(client.get(path)) == updated
        actual = json.dumps(receipts[-1]['request'], ensure_ascii=False)
        assert all(text in actual for text in [rewritten['text'], '桌左', '桌右'])
        assert all(text not in actual for text in ['突出青年', *[r['file_id'] for r in refs]])
        for invalid in [dict(finding, reference=3), dict(finding, position='outside')]:
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(findings=[invalid])), 'stop')])
            denied = execute(client, worker, client.post(url, json=dict(review, request_id=str(uuid4()))))
            assert denied['status'] == 'failed' and not denied.get('result') and '超出授权' in denied['error']
        assert replies.paths == ['/v1/chat/completions'] * 23
        # 多轮受控复核可能超过编辑窗口有效期。与浏览器一样只续本窗口，不抢占或改动内容。
        assert data(client.post(path + '/editor', json=dict(action='renew', edit_token=base['edit_token'])))['writable']
        correction = dict(review, request_id=str(uuid4()), prompt_correction=dict(review_id=task['task_id'], index=0))
        correction.pop('prompt_review')
        correction['storyboard_operation_id'] = str(uuid4())
        for i in [1, 2, 3, 4, 5, -1]:
            assert client.post(url, json=dict(correction, prompt_correction=dict(review_id=task['task_id'], index=i))).status_code == 422

        def fix(request):
            board = json.loads(request['messages'][-1]['content'])['storyboard']
            assert board['inspection']['correction'] == finding
            return json.dumps(dict(text='图2为桌左青年', check='身份已核对',
                                   codes=[r['code'] for r in board['prompt_review'][0]['references']]))

        replies.queue.extend([(lookup, 'tool_calls'), (fix, 'stop'), ('{"resolved":true,"findings":[]}', 'stop')])
        fixed = execute(client, worker, client.post(url, json=correction))
        assert fixed['status'] == 'succeeded', fixed
        assert fixed['result']['writing'] == dict(rewritten, text='图2为桌左青年')
        assert '发现 5 · 解决 1 · 仍存 4 · 新增 0' in fixed['result']['text']
        assert '图2为桌左青年' in receipts[-1]['request']['messages'][-1]['content']
        assert client.post(url, json=dict(correction, request_id=str(uuid4()))).status_code == 409
        for verdict, diagnostic in [
                (dict(resolved=True, findings=[other[2]]), '被遮挡'),
                (dict(resolved=False, findings=[], progress='编造'), '无进展'),
                (dict(resolved=False, findings=[], decision='需确认青年身份'), '需确认青年身份'),
                (dict(resolved=False, findings=[], evidence='intent'), '无进展'),
                (dict(resolved=False, findings=[], evidence='交代流向'), '两次'),
                (dict(resolved=False, findings=[], progress='桌左'), '两次')]:
            replies.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(findings=[finding])), 'stop')])
            record = execute(client, worker, client.post(url, json=dict(review, request_id=str(uuid4()))))
            if diagnostic == '被遮挡':
                repeated = dict(correction, request_id=str(uuid4()), prompt_correction=dict(review_id=record['task_id'], index=0))
                assert client.post(url, json=repeated).status_code == 409
            retry = dict(correction, request_id=str(uuid4()), storyboard_operation_id=str(uuid4()),
                         prompt_correction=dict(review_id=record['task_id'], index=0, retry=True))
            replies.queue.extend([(lookup, 'tool_calls'), (fix, 'stop'), (json.dumps(verdict), 'stop')])
            if diagnostic == '两次':
                replies.queue.extend([(lookup, 'tool_calls'), (fix, 'stop'), (json.dumps(verdict), 'stop')])
            stopped = execute(client, worker, client.post(url, json=retry))
            assert stopped['status'] == 'succeeded', stopped
            report = stopped['result']
            assert report['status'] == 'blocked' and not report.get('writing')
            assert diagnostic in report['text'] and '解决 0 · 仍存 1' in report['text'], report
            assert not replies.queue and data(client.get(path)) == updated
        # J-02。两个候选只改变图2身份。以实际生成回执发起独立审查，仅修正错位项。
        assert len(receipts) == 62
        assert data(client.post(path + '/editor', json=dict(action='renew', edit_token=base['edit_token'])))['writable']

        def measure(payload, *responses):
            offset = len(receipts)
            started = monotonic()
            replies.queue.extend([(lookup, 'tool_calls'), *((response, 'stop') for response in responses)])
            record = execute(client, worker, client.post(url, json=dict(payload, request_id=str(uuid4()))))
            assert record['status'] == 'succeeded', record
            usage = record['usage']
            print('J-02', record['task_id'], round((monotonic() - started)*1000), usage['stages'])
            assert sum(s['requests'] for s in usage['stages'].values()) == len(receipts) - offset == len(responses)+1
            assert data(client.get(path)) == updated
            return record

        good = '桌边双人合照，图1为桌右老年，图2为桌左青年'
        for text, issues in [(good, []), (good.replace('桌左青年', '桌右老年'), [finding])]:
            def compose(request):
                return json.dumps(dict(json.loads(propose(request)), text=text))

            candidate = measure(body, compose)['result']['writing']
            assert candidate == dict(rewritten, text=text)
            checked = measure(dict(review, prompt_review=[candidate]), json.dumps(dict(findings=issues)))
            assert text in receipts[-1]['request']['messages'][-1]['content']
            assert checked['result']['prompt_review'] == [dict(item, source=refs[1]) for item in issues]

        def repair(request):
            return json.dumps(dict(json.loads(fix(request)), text=good))

        repaired = measure(dict(correction, storyboard_operation_id=str(uuid4()), prompt_correction=dict(review_id=checked['task_id'], index=0)),
                           repair, '{"resolved":true,"findings":[]}')
        assert repaired['result']['writing'] == dict(rewritten, text=good)
        assert '发现 1 · 解决 1 · 仍存 0 · 新增 0' in repaired['result']['text']
        client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))).raise_for_status()
        unavailable = client.post(url, json=dict(body, request_id=str(uuid4())))
        assert unavailable.status_code == 400 and '工具结果' in unavailable.text
        assert len(receipts) == 73 and data(client.get(path)) == updated
        locations = data(client.get(files + file_id))['plan_locations']
        assert [(r['participant_id'], r['purpose']) for r in locations if r.get('position_id') == 'portrait'] == [
            ('right', '正文：体态'), ('left', '正文：主体')]
        stale = updated
        key = shots[-1]['id']
        copy = dict(target_id=str(uuid4()), name='只看递表', revision=stale['revision'],
                    basis_version=base['basis_version'], requirements=False, designs=False,
                    statement=False, objects=True, shot_ids=[key])
        rejected = client.post(path + '/copies?preview=true', json=copy)
        assert rejected.status_code == 422 and key in rejected.text and 'right' in rejected.text
        data(edit_refs('none', 'none'))
        retained = data(client.get(files + file_id))['plan_locations']
        assert retained == [r for r in locations if r.get('position_id') == 'portrait']
        assert client.delete(files + file_id + '/projects/project', params=dict(request_id=str(uuid4()))).status_code == 409
        preview = data(client.get(path + '/discard-preview'))['plan']['references']
        assert all(r in preview for r in retained)

        source = data(edit_refs(ref, 'none'))
        copy['revision'] = source['revision']
        target = path.rsplit('/', 1)[0] + '/' + copy['target_id']
        copied = data(client.post(path + '/copies', json=copy))
        assert copied['shots'] == source['shots'][-1:] and not copied.get('position_prompts')
        assert not copied['adopted_drafts'] and not data(client.get(target + '/discard-preview'))['plan']['tasks']
        token = str(uuid4())
        data(client.post(target + '/editor', json=dict(edit_token=token, action='open')))
        edit = dict(copied['shots'][0], picture='副本特写')
        changed = data(client.put(target, json=dict(base, name=copy['name'], edit_token=token, revision=1, edit_shot=edit)))
        assert data(client.get(path)) == source
        data(edit_refs('none', 'none'))
        data(client.post(path + '/editor', json=dict(edit_token=base['edit_token'], action='release')))
        discard = data(client.get(path + '/discard-preview'))
        client.delete(path, params=dict(token=discard['token'])).raise_for_status()
        assert client.get(path).status_code == 404 and data(client.get(target)) == changed
        use, = data(client.get(files + file_id))['plan_locations']
        assert use['plan_id'] == copied['id'] and use['shot_id'] == key
        assert client.delete(files + file_id).status_code == 409 and len(receipts) == 73
