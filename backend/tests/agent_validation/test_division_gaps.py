"""P-01 两个入口在真实回环实收与业务重读处对照。"""
from hashlib import sha256
import json

import pytest

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .shooting_baseline import DIRECTING, DRAFT, stream_provider


def divide(draft, repair, *, multiple=False):
    assert not (BACKEND / '.env').exists()
    raw = '雨🌧。\n---\n雨🌧。开灯。收工。'
    version = sha256(raw.encode()).hexdigest()

    def answer(request):
        prompt = json.loads(request['messages'][-1]['content'])
        parts = ['收工。', '雨🌧。', '雨🌧。'] if prompt.get('script_text') == raw else repair
        if multiple:
            parts = ['开灯。'] if prompt['script_text'] == raw else [prompt['script_text']]
        return json.dumps(dict(scenes=[dict(title=str(i), excerpt=s, purpose='转场')
                                       for i, s in enumerate(parts)]), ensure_ascii=False)

    with workload(answer, provider_handler=stream_provider) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        classes = [dict(id='body', start=0, end=len(raw), excerpt=raw, category='剧情正文')]
        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=classes,
                                       expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        path = DRAFT if draft else DIRECTING + '/division/tasks'
        data = dict(stage='division', revision=0, scenes=[]) if draft else dict(request_id='test')
        task = client.post(path, json=dict(data, source_version=version)).raise_for_status().json()['data']['task_id']
        worker = launch(interrupt=None if multiple else 'division-two')
        base = '/api/v1/film/tasks/' + task
        wait_for(worker, lambda: get(base + '/status')['status'] in {'succeeded', 'failed'})
        result = get(base + '/result')
        opened = get(DRAFT if draft else DIRECTING + '/division/analyses/' + task)
        return result, opened, receipts


@pytest.mark.parametrize('draft', [True, False])
def test_correct_order_locally_and_send_only_unicode_gap(draft):
    result, opened, receipts = divide(draft, ['开灯。'])
    assert result['status'] == 'succeeded', result['error']
    _, repair = receipts
    payload = json.loads(repair['request']['messages'][-1]['content'])
    assert payload['script_text'] == '开灯。' and payload['source_start'] == 11
    assert '收工。' not in json.dumps(repair['request'], ensure_ascii=False)
    assert result['usage']['plan']['corrections'] == 1
    scenes = result['result']['scenes']
    assert [row['title'] for row in scenes] == ['1', '2', '0', '0']
    if draft:
        assert [row['span'] for row in opened['candidates']] == [
            dict(start=a, end=b) for a, b in [(0, 3), (8, 11), (11, 14), (14, 17)]]
    else:
        assert opened['result']['scenes'] == scenes


@pytest.mark.parametrize('draft', [True, False])
def test_rejected_patch_reports_gap_and_reliable_ranges(draft):
    result, opened, receipts = divide(draft, ['无关。'])
    assert len(receipts) == 2
    assert result['status'] == 'failed'
    assert all(mark in result['error'] for mark in ['[11,14)', '[8,11)', '[14,17)', '摘录']), result['error']
    assert not (opened['candidates'] if draft else opened['result'])


def test_one_diagnosis_corrects_disjoint_ranges_in_one_round():
    result, opened, receipts = divide(False, [], multiple=True)
    assert result['status'] == 'succeeded'
    parts = [json.loads(row['request']['messages'][-1]['content'])['script_text'] for row in receipts[1:]]
    assert parts == ['雨🌧。', '雨🌧。', '收工。']
    assert len(opened['result']['scenes']) == 4
    assert result['usage']['plan']['corrections'] == 1
