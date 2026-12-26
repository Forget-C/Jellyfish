"""真实浏览器接管及独立设备保存，逐例使用空 MySQL。"""
import json
import os
import subprocess
from time import sleep

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .handover import passage


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
def test_window(tmp_path):
    arrived, release = tmp_path / 'arrived', tmp_path / 'release'
    text = '雨停了。'

    def hold(request):
        assert json.loads(request['messages'][-1]['content'])['raw_text'] == text
        arrived.touch()
        for _ in range(600):
            if release.exists():
                return json.dumps(dict(classifications=[passage(text, '雨停了')]))
            sleep(.1)
        pytest.fail('接管超时')

    with workload(iter([(hold, 'stop')]), provider_handler=provider, mysql=True) as (client, _, calls, launch):
        before = client.get(CHAPTER).raise_for_status().json()['data']
        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=before['basis_version'])).raise_for_status()
        launch()
        try:
            subprocess.run(['node', 'tests/chapterMysqlWindow.mjs', str(client.base_url).rstrip('/'),
                            tmp_path / 'vite', arrived, release], cwd=BACKEND.parent / 'front', check=True)
        finally:
            release.touch()
        assert len(calls) == 1
