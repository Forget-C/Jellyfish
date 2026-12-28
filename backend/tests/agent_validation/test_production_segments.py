"""从交互工作台核对制作能力、分段与冲突保留。"""
import asyncio
import json

import pytest

from .controlled import BACKEND, CHAPTER, wait_for
from .storyboard_receipts import storyboard_workload
from .shooting_baseline import DIRECTING, stream_provider

FIRST = '兄弟走到桌边站定。'
SECOND = '两人面对面交谈。'


async def seed_props(database):
    from PIL import Image
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from app.models.studio import Prop, PropImage, FileItem

    engine = create_async_engine(f'sqlite+aiosqlite:///{database}')
    try:
        async with async_sessionmaker(engine).begin() as db:
            for name, color in zip(('红伞', '蓝伞'), ('red', 'blue')):
                image = database.parent / f'{color}.png'
                Image.new('RGB', (8, 8), color).save(image)
                db.add(Prop(tenant_id='default', id=color, project_id='project', name=name))
                db.add(FileItem(tenant_id='default', owner_user_id='admin', id=color, type='image',
                                name=image.name, storage_key=image.name, content_type='image/png',
                                size_bytes=image.stat().st_size))
                await db.flush()
                db.add(PropImage(prop_id=color, file_id=color, view_angle='FRONT', is_primary=True))
    finally:
        await engine.dispose()


@pytest.mark.parametrize('scenario', ['legal', 'segment-return-3', 'segment-call-4', 'segment-unrecorded', 'adopted', 'conflict', 'later', 'edited', 'retry', 'looks', 'middle', 'rewrite'])
def test_production_segments(scenario):
    production_segments(scenario)


def production_segments(scenario, **options):
    legal = scenario != 'conflict'
    later = scenario in ('later', 'edited', 'retry')
    unavailable = scenario == 'retry'
    middle = scenario == 'middle'
    rewrite = scenario == 'rewrite'
    revised = '蓝伞缓缓展开。'
    reviews = []
    # 旧角色相册已退出动态选图，用仍支持动态主图的两件道具核对分段引用。
    looks = scenario == 'looks' or middle or rewrite
    drafts = []
    assert not (BACKEND / '.env').exists()
    first, second = (FIRST, SECOND) if legal else ('从零到第六秒，' + FIRST, '随后两人连续交谈四秒。')
    if looks:
        first, second = '红伞靠在桌边。', '蓝伞展开。'
    lines = [first, second]
    if middle or rewrite:
        lines.append('红伞滑落。')
    source = ''.join(lines)
    ids = []
    modes_used = ['subject_reference'] * len(lines) if looks else ['text_to_video', 'first_frame']

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if rewrite and request.get('tools'):
            if any(m['role'] == 'tool' for m in request['messages']):
                return '已处理分镜。'
            return [dict(type='function', id='repair', function=dict(name='repair_storyboard_issue',
                    arguments=json.dumps(dict(issue=0, approach='让蓝伞缓缓展开。'))))]
        if 'organization_inputs' in inputs:
            state = dict(position='桌边', facing='彼此', held_objects='无', motion='停在原处', sound='保留店内底噪')
            return json.dumps(dict(shots=[dict(id='conversation', segments=[
                dict(id='arrival', excerpt=first, seconds=5 if legal else 6, ratio='16:9',
                     resolution='720p', mode=modes_used[0], end_state=state),
                dict(id='dialogue', excerpt=second, seconds=5 if legal else 4, ratio='16:9',
                     resolution='720p', mode=modes_used[1], start_state=state, cut_reason='展示另一把伞' if looks else '站定后开始交谈', **({'end_state': state} if middle or rewrite else {})),
                *([dict(id='exit', excerpt=lines[2], seconds=5, ratio='16:9', resolution='720p',
                        mode=modes_used[2], start_state=state, cut_reason='展开后切回红伞')] if middle or rewrite else []),
            ])]))
        if 'prompt_unit' in inputs:
            return json.dumps(dict(segments=[dict(kind='text', text=revised if 'review_findings' in inputs else inputs['prompt_unit']['excerpt'])],
                                   designs=[dict(card_id=item['card']['id'], placement='before') for item in inputs['designs']]))
        if 'storyboard_draft' in inputs:
            reviews.append(inputs)
            if rewrite and len(reviews) == 1:
                return json.dumps(dict(issues=[dict(kind='conflict', shot_ids=['conversation'],
                    requirements='展开节奏需要明确', suggestion='修正提示词',
                    prompt_unit_ids=[inputs['video_prompts'][1]['card_id']])]))
            return json.dumps(dict(issues=[]))
        if looks and not ids:
            return json.dumps(dict(objects=[dict(kind='prop', name=line[:2], excerpt=line)
                                            for line in (first, second)]))
        drafts.append(source)
        shot = dict(id='conversation', excerpt=source, estimated_seconds=5 * len(lines))
        if looks:
            shot.update(object_ids=ids, occurrences=[dict(id='arrival', excerpt=first, object_ids=ids[:1]),
                                                      dict(id='dialogue', excerpt=second, object_ids=ids[1:])])
        if middle or rewrite:
            shot['occurrences'].append(dict(id='exit', excerpt=lines[2], object_ids=ids[:1]))
        return json.dumps(dict(shots=[shot]))

    def observe(receipts, case):
        class Listener(stream_provider(receipts, case)):
            def do_POST(self):
                if (unavailable and len(receipts) == 2) or (middle and len(receipts) == 4):
                    size = int(self.headers['Content-Length'])
                    receipts.append(dict(request=json.loads(self.rfile.read(size)), size=size, http=400))
                    self.send_error(400, 'Planning unavailable')
                    return
                super().do_POST()

        return Listener

    with storyboard_workload(reply, provider_handler=observe, isolated_images=looks, **options) as (client, database, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def post(path, **body):
            response = client.post(path, json=body)
            assert response.is_success, response.text
            return response.json()['data']

        provider = get('/api/v1/llm/providers/video')
        modes = {mode: dict(ratios=['16:9'], duration_by_resolution={'720p': [5]})
                 for mode in ('text_to_video', 'first_frame', 'first_last_frames')}
        if looks:
            modes['subject_reference'] = dict(modes['text_to_video'], max_references=1, reference_kinds=['image'])
        target = post('/api/v1/llm/models', id='cd' * 16, name='viduq2' if looks else 'viduq2-pro', category='video',
                      provider_id=provider['id'], capability_profile=dict(video_modes=modes))
        client.patch(CHAPTER, json=dict(raw_text=source, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        scene = post(DIRECTING + '/sequences', title='店内', position=0, source_version=get(DIRECTING)['source_version'],
                     span=dict(start=0, end=len(source)))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        if looks:
            from .test_admission import execute
            asyncio.run(seed_props(database))
            path = tasks.removesuffix('/storyboards') + '/objects'
            worker = launch()
            extraction = execute(client, worker, client.post(path + '/extractions/tasks', json=dict(request_id='looks', model_id='model')))
            assert extraction['status'] == 'succeeded', extraction
            prepared = get(path)
            for i, color in enumerate(('red', 'blue')):
                ids.append(prepared['objects'][i]['id'])
                response = client.put(path + '/' + ids[-1], json=dict(expected_revision=prepared['revision'], asset_id=color))
                assert response.is_success, response.text
                prepared = response.json()['data']
                assert prepared['objects'][i]['image_file_id'] == color
            assert len(receipts) == 1
        offset = len(receipts)
        accepted = post(tasks, request_id='plan', name='分镜', text_model_id='model', production_model_id=None if later else target['id'],
                        pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        assert len(receipts) == offset
        task = accepted['task_id']
        detail = tasks + '/' + task
        if scenario in ('segment-return-3', 'segment-call-4', 'segment-unrecorded', 'adopted'):
            committed = scenario == 'adopted'
            interrupted = launch(interrupt=scenario)
            assert interrupted.wait(timeout=45) == (82 if committed else 81)
            assert len(receipts) == (5 if committed else 3)
            assert get(detail)['status'] == ('succeeded' if committed else 'running')
        if not looks:
            worker = launch()
        canvas_path = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'

        def finish(path):
            wait_for(worker, lambda: get(path)['status'] in ('failed', 'succeeded') or
                     get(path)['stage'] == 'awaiting_storyboard_answer')
            return get(path)

        result = finish(detail)
        canvas = get(canvas_path)
        if scenario == 'segment-unrecorded':
            outcome = get('/api/v1/film/tasks/' + task + '/result')
            print(task, result['status'], outcome['error'], len(receipts))
            assert result['status'] == 'failed' and '重复计费' in str(outcome['error'])
            assert len(receipts) == 3
            assert outcome['result']['budget']['pending_output'] > 0
            return
        if middle:
            print(task, result['status'], [r['size'] for r in receipts])
            assert result['status'] == 'failed', result
            basis = get(detail + '/retry/basis')
            task = post(detail + '/retry', request_id='middle', basis_token=basis['basis']['token'])['task_id']
            result = finish(tasks + '/' + task)
            canvas = get(canvas_path)
        if later:
            assert result['status'] == 'succeeded'
            design_task = task
            [design] = canvas['document']['storyboard']['shots']
            assert not design['model_card_ids'] and result['production_base_revision'] == canvas['revision']
            offset = len(receipts)
            print(task, 'design', offset)
            assert get('/api/v1/film/tasks/' + task + '/result')['usage']['plan']['requests'] == offset
            production = detail + '/production'
            command = dict(request_id='later', expected_revision=canvas['revision'], production_model_id=target['id'])
            if scenario == 'edited':
                next(c for c in canvas['document']['cards'] if c['id'] == design['card_id'])['name'] = '修改镜头'
                edited = client.put(canvas_path, json=dict(request_id='edited', expected_revision=canvas['revision'],
                                                           document=canvas['document'])).raise_for_status().json()['data']
                command['expected_revision'] = edited['revision']
                denied = client.post(production, json=command)
                assert denied.status_code == 409 and '已修改' in denied.text
                assert len(receipts) == offset and get(canvas_path)['revision'] == edited['revision']
                return
            task = post(production, **command)['task_id']
            assert post(production, **command)['task_id'] == task
            detail = tasks + '/' + task
            result = finish(detail)
            if unavailable:
                assert result['status'] == 'failed', result
                assert get(canvas_path)['document'] == canvas['document']
                unavailable = False
                basis = get(detail + '/retry/basis')
                assert basis['production_only']
                task = post(detail + '/retry', request_id='retry', basis_token=basis['basis']['token'])['task_id']
                result = finish(tasks + '/' + task)
            canvas = get(canvas_path)
            assert drafts == [source]
            assert task != design_task and get(tasks + '/' + design_task)['status'] == 'succeeded'
            assert get('/api/v1/film/tasks/' + design_task + '/result')['usage']['plan']['requests'] == offset
            assert len(receipts) - offset == (5 if scenario == 'retry' else 4)
            assert canvas['document']['storyboard']['shots'][0]['shot_id'] == design['shot_id']
        print(task, result['status'], [r['size'] for r in receipts])
        assert receipts and all(r['request']['model'] == 'gpt-4o' for r in receipts)
        assert get('/api/v1/film/tasks/' + task + '/result')['usage']['plan']['requests'] == len(receipts) - offset
        if legal:
            before_compile = len(receipts)
            units = [json.loads(next(m['content'] for m in reversed(r['request']['messages']) if m['role'] == 'user'))
                     for r in receipts]
            writers = [u for u in units if 'prompt_unit' in u]
            if rewrite:
                assert [u['script_text'] for u in writers] == lines + lines[1:], result
                assert writers[2]['prompt_unit']['previous_segment_text'] == second
                assert writers[4]['prompt_unit']['previous_segment_text'] == revised
                assert len(reviews) == 2
                writers = writers[:1] + writers[3:]
            if middle:
                assert [u['script_text'] for u in writers] == [first, second, second, lines[2]], result
                assert writers[1] == writers[2]
                writers.pop(1)
                assert writers[2]['prompt_unit']['previous_segment_text'] == second
            assert [u['script_text'] for u in writers] == lines, result
            if looks:
                [plan] = [u['organization_inputs'][0] for u in units if 'organization_inputs' in u]
                assert [unit['reference_count'] for unit in plan['units']] == [1] * len(lines)
                assert [obj['image_file_id'] for obj in result['frozen_basis']['objects']] == [None, None]
            assert result['review_state'] == 'passed', result
            [shot] = canvas['document']['storyboard']['shots']
            assert shot['estimated_seconds'] == 5 * len(lines)
            first_unit, second_unit = [u['prompt_unit'] for u in writers[:2]]
            assert 'previous_segment_text' not in first_unit
            assert second_unit['previous_segment_text'] == first
            assert first_unit['segment']['end_state'] == second_unit['segment']['start_state']
            for index, writer in enumerate(writers):
                unit = writer['prompt_unit']
                model_id = shot['segments'][index]['model_card_id']
                assert unit['card_id'] == model_id and unit['shot']['model_card_ids'] == [model_id]
                assert unit['shot']['segments'] == [unit['segment']]
                if looks:
                    [reference] = writer['references']
                    assert reference['card']['scene_object_source']['object_id'] == ids[index % 2]
                    assert unit['shot']['object_ids'] == [ids[index % 2]]
                    assert ids[1 - index % 2] not in json.dumps(writer)
                    check = post(f"/api/v1/studio/generation-canvases/{accepted['canvas_id']}/precheck?project_id=project",
                                 card_id=model_id)
                    assert [item['file_id'] for item in check['input']['media']] == [('red', 'blue')[index % 2]], check
                else:
                    assert not writer['references']
                get(f"/api/v1/studio/generation-canvases/{accepted['canvas_id']}/cards/{model_id}/compile?project_id=project")
            assert not get(f"/api/v1/studio/generation-canvases/{accepted['canvas_id']}/runtime?project_id=project")['runs']
            assert len(receipts) == before_compile
            if not later and not rewrite:
                assert before_compile == 5 + offset + 2 * middle
            cards = {card['id']: card for card in canvas['document']['cards']}
            assert [cards[s['model_card_id']]['prompt']['segments'][0]['text']
                    for s in shot['segments']] == ([first, revised, lines[2]] if rewrite else lines), result
            assert [(s['seconds'], s['mode']) for s in shot['segments']] == [(5, mode) for mode in modes_used]
            if scenario in ('looks', 'rewrite'):
                return task, writers, shot, cards, reviews, len([u for u in units if 'prompt_unit' in u])
            if scenario == 'legal':
                base = canvas_path.split('?')[0]
                for index, segment in enumerate(shot['segments']):
                    check = post(base + '/precheck?project_id=project', card_id=segment['model_card_id'])
                    assert check['revision'] == canvas['revision']
                    assert check['can_run'] == (index == 0), check
                    if index:
                        assert any('帧' in d['message'] for d in check['diagnostics']), check
                assert len(receipts) == before_compile
                check_path = tasks.removesuffix('/storyboards') + '/canvases/' + accepted['canvas_id'] + '/continuity-check'
                review_id = post(check_path + '/tasks', request_id='check', expected_revision=canvas['revision'])['task_id']
                assert finish(tasks + '/' + review_id)['status'] == 'succeeded'
                assert get(check_path)['candidate']['base_revision'] == canvas['revision']
                assert get(check_path)['review_state'] == 'passed'
                usage = get('/api/v1/film/tasks/' + review_id + '/result')['usage']
                assert usage['plan']['requests'] == len(receipts) - before_compile == 1
                edited = get(canvas_path)
                assert edited == canvas
                card_id = shot['segments'][0]['model_card_id']
                card = next(c for c in edited['document']['cards'] if c['id'] == card_id)
                card['config']['seconds'] = 6
                card['prompt']['segments'][0]['text'] += ' @图片999'
                client.put(canvas_path, json=dict(request_id='unresolved', expected_revision=canvas['revision'],
                                                  document=edited['document'])).raise_for_status()
                blocked = post(base + '/precheck?project_id=project', card_id=card_id)
                assert not blocked['can_run'] and not blocked['preview_token']
                issues = {d['code']: d for d in blocked['diagnostics']}
                assert 'run' in issues['UNCONFIRMED_REFERENCE']['blocks']
                mismatch = issues['VIDEO_PARAMETER_DECLARATION_MISMATCH']
                assert mismatch['target']['path'] == ['config', 'seconds'] and not mismatch['blocks']
                assert not get(base + '/runtime?project_id=project')['runs']
                assert len(receipts) == before_compile + 1
        else:
            assert not canvas['document'].get('storyboard')
            assert result['candidate']['document']['storyboard']['shots'][0]['estimated_seconds'] == 10
            assert result['production_conflicts'][0]['model_id'] == target['id']
            assert '6 秒' in result['production_conflicts'][0]['requirements']
