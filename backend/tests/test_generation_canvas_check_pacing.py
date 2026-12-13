"""镜头时长只用于创作，生成前预览和单项执行都不应再派生 P06。"""
import pytest

from tests.test_generation_canvas_check_consistency import save_requirements
from tests.test_generation_canvas_check_selection import run_request
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.parametrize('text', ['预计 10 秒', '固定 8 秒', '前半段留 3 秒，之后接人物反应。'])
@pytest.mark.asyncio
async def test_duration_does_not_schedule_a_comparison_or_interpretation(runtime, text):
    shot = {'id': 'shot', 'type': 'direction.shot',
            'estimated_duration': {'state': 'fact', 'text': text, 'purpose': 'constraint'}}
    checks = await save_requirements(runtime, [shot])
    preview = (await runtime.client.get(checks)).raise_for_status().json()['data']
    assert text in preview['basis']['input']['text']
    assert 'P06' not in [category['id'] for category in preview['categories']]
    assert all(item['category'] != 'P06' for item in preview['items'])
    request = run_request(preview, item_id='P06:shot:estimated_duration')
    response = await runtime.client.post(checks + '/runs', json=request)
    assert response.status_code == 422
    assert (await runtime.client.get(checks + '/reports')).json()['data'] == []
