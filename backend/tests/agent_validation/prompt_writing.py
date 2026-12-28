"""P-05。在同一实收窗口运行前端设计草稿和选卡助手，需 front 的 Node 依赖。"""
import json
import subprocess

from .controlled import BACKEND, provider
from .lab_mysql_admission import _wait
from .lab_mysql_answers import _tool
from .storyboard_receipts import storyboard_workload


def test_prompt_writing():
    prompt_writing()


def prompt_writing(**options):
    card_id = "ab" * 16
    target = dict(kind='model_prompt_segment', segment_id='body', basis_ids=[])
    change = dict(kind='edit_field', change=dict(card_id=card_id, text='雨夜的街道', target=target))
    answers = iter([_tool('read_canvas'), _tool('preview_canvas_changes', groups=[
        dict(title='自由初稿', changes=[change])]), ('初稿已准备', 'stop')])
    with storyboard_workload(answers, provider_handler=provider, isolated_images=True, **options) as (api, _, receipts, _):
        api.patch('/api/v1/llm/models/model', json={'capability_profile': {
            'tool_calling': {'declaration': 'supported'}}}).raise_for_status()
        base = '/api/v1/studio'
        canvases = base + '/generation-canvases'
        canvas = api.post(canvases, json=dict(name='夜景')).raise_for_status().json()['data']
        path = canvases + '/' + canvas['id']
        url = base + '/chat/sessions/canvas/' + canvas['id']

        def read():
            return api.get(path).raise_for_status().json()['data']

        draft = dict(canvas['document'], cards=[dict(id=card_id, type='model.image'),
                                                dict(id='other', type='content.text', text='未选雪山')])
        api.put(path, json=dict(request_id='seed', expected_revision=canvas['revision'],
                                document=draft)).raise_for_status()
        saved = read()
        script = """
            import {loadFrontendModule} from './tests/load-frontend-module.mjs'
            const {stillDraft} = await loadFrontendModule('pages/aiStudio/chapter/components/stillDraft')
            const plan = {shot_designs: {street: [{part:'camera',content:{text:'固定机位'}}]}}
            const row = {shot_id:'street', position:{purpose:'image', intent:'街道夜景'}}
            console.log(JSON.stringify([stillDraft(plan,row),stillDraft({},row)]))
        """
        output = subprocess.check_output(['node', '--input-type=module', '-e', script],
                                         cwd=BACKEND.parent / 'front', text=True, timeout=15)
        rule, missing = json.loads(output)
        assert rule == {'text': '对应意图：街道夜景\n摄影：固定机位'}
        assert missing == {'issue': '请补充本位置的摄影方向'}
        assert not receipts and read() == saved

        text = '仅为选中的生成卡编写提示词，提交正文修改建议，不生成媒体，不修改设计。\n本次生成建议 · 雨夜'
        body = dict(request_id='write', text=text, context=dict(
            draft=saved['document'], revision=saved['revision'], scope='selection', card_ids=[card_id]))
        assert api.post(url + '/turns', json=body).status_code == 202

        def turns():
            response = api.get(url + '/snapshot')
            if response.status_code == 409:
                return []
            return response.raise_for_status().json()['data']['history']['turns']

        _wait(turns)
        turn, = turns()
        print(turn['operation'])
        assert turn['operation']['settled_requests'] == len(receipts) == 3
        assert turn['proposal'] and not turn['generation']
        assert [t['name'] for t in turn['tool_calls']] == ['read_canvas', 'preview_canvas_changes']
        assert text in str(receipts[0]['request']['messages']).replace('\\n', '\n')
        assert '未选雪山' not in str(receipts)
        assert read()['document'] == saved['document']
        api.post(url + '/proposals/write', json=dict(action='approve',
                 expected_revision=saved['revision'])).raise_for_status()
        free, other = read()['document']['cards']
        assert free['prompt']['segments'][0]['text'] == '雨夜的街道'
        assert other == saved['document']['cards'][1]
        assert not api.get(path + '/runtime').raise_for_status().json()['data']['runs']
        assert len(receipts) == 3
        return card_id, len(receipts)
