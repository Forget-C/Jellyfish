"""从交互工作台核对制作能力、分段与冲突保留。"""
import json

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .shooting_baseline import DIRECTING, stream_provider

FIRST = '兄弟走到桌边站定。'
SECOND = '两人面对面交谈。'


@pytest.mark.parametrize('scenario', ['legal', 'conflict', 'later', 'edited', 'retry'])
def test_production_segments(scenario):
    legal = scenario != 'conflict'
    later = scenario in ('later', 'edited', 'retry')
    unavailable = scenario == 'retry'
    drafts = []
    assert not (BACKEND / '.env').exists()
    first, second = (FIRST, SECOND) if legal else ('从零到第六秒，' + FIRST, '随后两人连续交谈四秒。')
    source = first + second

    def reply(request):
        inputs = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if 'organization_inputs' in inputs:
            state = dict(position='桌边', facing='彼此', held_objects='无', motion='停在原处', sound='保留店内底噪')
            return json.dumps(dict(shots=[dict(id='conversation', segments=[
                dict(id='arrival', excerpt=first, seconds=5 if legal else 6, ratio='16:9',
                     resolution='720p', mode='text_to_video', end_state=state),
                dict(id='dialogue', excerpt=second, seconds=5 if legal else 4, ratio='16:9',
                     resolution='720p', mode='first_frame', start_state=state, cut_reason='站定后开始交谈'),
            ])]))
        if 'prompt_unit' in inputs:
            return json.dumps(dict(segments=[dict(kind='text', text=inputs['prompt_unit']['excerpt'])],
                                   designs=[dict(card_id=item['card']['id'], placement='before') for item in inputs['designs']]))
        if 'storyboard_draft' in inputs:
            return json.dumps(dict(issues=[]))
        drafts.append(source)
        return json.dumps(dict(shots=[dict(id='conversation', excerpt=source, estimated_seconds=10)]))

    paths = []

    def observe(receipts, case):
        class Listener(stream_provider(receipts, case)):
            def do_POST(self):
                if unavailable and len(receipts) == 2:
                    size = int(self.headers['Content-Length'])
                    receipts.append(dict(request=json.loads(self.rfile.read(size)), size=size, http=400))
                    self.send_error(400, 'Planning unavailable')
                    return
                super().do_POST()

            def parse_request(self):
                parsed = super().parse_request()
                if parsed:
                    paths.append((self.command, self.path))
                return parsed

        return Listener

    with workload(reply, provider_handler=observe) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def post(path, **body):
            return client.post(path, json=body).raise_for_status().json()['data']

        endpoint = get('/api/v1/llm/providers/provider')['base_url']
        provider = post('/api/v1/llm/providers', id='video', name='video', provider_key='vidu',
                        api_key='synthetic', base_url=endpoint + '/video')
        modes = {mode: dict(ratios=['16:9'], duration_by_resolution={'720p': [5]})
                 for mode in ('text_to_video', 'first_frame', 'first_last_frames')}
        target = post('/api/v1/llm/models', id='target', name='viduq2-pro', category='video',
                      provider_id=provider['id'], capability_profile=dict(video_modes=modes))
        client.patch(CHAPTER, json=dict(raw_text=source, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        scene = post(DIRECTING + '/sequences', title='店内', position=0, source_version=get(DIRECTING)['source_version'],
                     span=dict(start=0, end=len(source)))
        tasks = DIRECTING + '/sequences/' + scene['id'] + '/storyboards'
        accepted = post(tasks, request_id='plan', name='分镜', text_model_id='model', production_model_id=None if later else target['id'],
                        pending_modality='video', basis_token=get(tasks + '/basis')['token'], interactive=True)
        assert not paths
        task = accepted['task_id']
        detail = tasks + '/' + task
        worker = launch()
        canvas_path = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'

        def finish(path):
            wait_for(worker, lambda: get(path)['status'] in ('failed', 'succeeded') or
                     get(path)['stage'] == 'awaiting_storyboard_answer')
            return get(path)

        result = finish(detail)
        canvas = get(canvas_path)
        offset = 0
        if later:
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
                assert len(paths) == offset and get(canvas_path)['revision'] == edited['revision']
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
            assert canvas['document']['storyboard']['shots'][0]['shot_id'] == design['shot_id']
        print(task, result['status'], [r['size'] for r in receipts])
        assert paths == [('POST', '/v1/chat/completions')] * len(receipts)
        assert receipts and all(r['request']['model'] == 'gpt-4o' for r in receipts)
        assert get('/api/v1/film/tasks/' + task + '/result')['usage']['plan']['requests'] == len(receipts) - offset
        if legal:
            assert result['review_state'] == 'passed', result
            [shot] = canvas['document']['storyboard']['shots']
            assert shot['estimated_seconds'] == 10
            cards = {card['id']: card for card in canvas['document']['cards']}
            assert [cards[s['model_card_id']]['prompt']['segments'][0]['text']
                    for s in shot['segments']] == [FIRST, SECOND]
            assert [(s['seconds'], s['mode']) for s in shot['segments']] == [(5, 'text_to_video'), (5, 'first_frame')]
        else:
            assert not canvas['document'].get('storyboard')
            assert result['candidate']['document']['storyboard']['shots'][0]['estimated_seconds'] == 10
            assert result['production_conflicts'][0]['model_id'] == target['id']
            assert '6 秒' in result['production_conflicts'][0]['requirements']
