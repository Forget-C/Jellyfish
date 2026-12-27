"""只核对合成回放的实收和公开交付，不固定后续产品的内部计数方式。"""
import json

import pytest

from .shooting_baseline import measure


def test_division_repairs_missing_tail():
    result, opened, receipts = measure('draft-gap')
    assert result['status'] == 'succeeded'
    assert [row['excerpt'] for row in result['result']['scenes']] == ['前厅点灯。', '次日，后院下雨。']
    assert [row['span'] for row in opened['candidates']] == [dict(start=0, end=5), dict(start=5, end=13)]
    segments = [json.loads(row['request']['messages'][-1]['content']).get('script_text') for row in receipts]
    assert segments == [None, '前厅点灯。次日，后院下雨。', '次日，后院下雨。']


def test_division_stops_before_third_request():
    result, opened, receipts = measure('draft-gap', tight=True)
    assert len(receipts) == 2
    assert result['status'] == 'failed' and '请求次数' in result['error']
    assert not opened['candidates']


@pytest.mark.parametrize('tight', [False, True])
def test_complete_division(tight):
    result, opened, receipts = measure('draft', tight=tight)
    assert result['status'] == 'succeeded'
    assert [row['title'] for row in opened['candidates']] == ['前厅', '后院']
    assert len(receipts) == 2


@pytest.mark.parametrize('case', ['bench', 'bench-gap', 'check'])
def test_workbench_reopen(case):
    result, opened, receipts = measure(case)
    assert result['status'] == 'succeeded'
    assert opened['report' if case == 'check' else 'result'] == result['result']
    assert receipts and all(row['http'] == 200 for row in receipts)


@pytest.mark.parametrize('case', ['projects/project', 'library'])
def test_appearance_text(case):
    result, opened, receipts = measure(case)
    assert result['status'] == 'succeeded'
    assert opened['result']['text'] == '黑色短发，左眉疤痕。'
    request, = receipts
    body = request['request']
    assert not body.get('stream') and not body.get('tools')
    system, selected = body['messages']
    assert system['role'] == 'system' and isinstance(system['content'], str)
    assert selected == dict(role='user', content='黑色短发，左眉疤痕。')
    stage = opened['usage']['stages']['text_chat']
    assert stage['requests'] == stage['unavailable'] == 1
    assert stage['tools'] == 0 and opened['outputs'] == []


@pytest.mark.parametrize('case', ['actor', 'actor-fallback'])
def test_asset_analysis(case):
    result, opened, receipts = measure(case)
    assert result['status'] == 'succeeded'
    assert opened['result']['suggestions'][0]['value'] == '黑色短发'
    assert receipts[0]['request'].get('response_format')
    if case == 'actor-fallback':
        assert 'response_format' not in receipts[-1]['request']
    assert [row['http'] for row in receipts] == ([400, 200] if case == 'actor-fallback' else [200])
    stage = opened["usage"]["stages"]["script_character_portrait"]
    assert stage["requests"] == stage["unavailable"] == len(receipts)


def test_unlocatable_excerpt_fails_after_full_recheck():
    result, opened, receipts = measure('draft-unlocatable')
    assert result['status'] == 'failed' and not opened['candidates']
    assert '修正摘录无法定位' in result['error'] and '[0,13)' in result['error']
    assert [row['http'] for row in receipts] == [200, 200, 200]
    classification, first, retry = [json.loads(row['request']['messages'][-1]['content']) for row in receipts]
    assert classification['raw_text'] == '前厅点灯。次日，后院下雨。'
    assert first['script_text'] == retry['script_text'] == classification['raw_text']
    assert first['instruction'] != retry['instruction']
    for row in receipts[1:]:
        assert json.loads(row['response'])['scenes'][0]['excerpt'] == '海边落雪。'


def test_unknown_case_rejected_before_launch(monkeypatch):
    def unexpected_launch(*args, **kwargs):
        pytest.fail('未知样本不应启动服务')

    monkeypatch.setattr('tests.agent_validation.shooting_baseline.workload', unexpected_launch)
    with pytest.raises(ValueError, match='bench-typo'):
        measure('bench-typo')


@pytest.mark.parametrize('scope', ['projects/project', 'library'])
def test_appearance_optimization(scope):
    result, opened, receipts = measure(scope + '/optimize')
    assert result['status'] == 'succeeded'
    assert opened['result']['text'] == '黑色短发，左眉有疤。'
    request, = receipts
    assert request['request']['messages'][-1]['content'] == '黑色短发，左眉疤痕。'
