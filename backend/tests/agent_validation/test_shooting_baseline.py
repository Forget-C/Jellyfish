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
    assert request['request']['messages'][-1]['content'] == '黑色短发，左眉疤痕。'


@pytest.mark.parametrize('case', ['actor', 'actor-fallback'])
def test_asset_analysis(case):
    result, opened, receipts = measure(case)
    assert result['status'] == 'succeeded'
    assert opened['result']['suggestions'][0]['value'] == '黑色短发'
    assert receipts[0]['request'].get('response_format')
    if case == 'actor-fallback':
        assert 'response_format' not in receipts[-1]['request']
    assert [row['http'] for row in receipts] == ([400, 200] if case == 'actor-fallback' else [200])


def test_unlocatable_excerpt_exhausts_recheck():
    result, opened, receipts = measure('draft-unlocatable')
    assert result['status'] == 'failed' and not opened['candidates']
    assert len(receipts) == 3
