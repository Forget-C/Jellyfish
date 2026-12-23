"""在新的隔离 MySQL 空库上核对改稿与待答来源的共同成败。"""
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload, wait_for
from .controlled import CHAPTER
from .test_mysql_budget import measured, submit


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
def test_pending_source_on_save():
    call = dict(type='function', id='read', function=dict(name='search_source', arguments=json.dumps(dict(query='林渡'))))
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":1}}'}
    with workload(iter([([call], 'tool_calls')]), worker_env=options, provider_handler=measured,
                  mysql=True) as (client, _, requests, launch):
        task, get = submit(client, interactive=True)
        worker = launch()
        wait_for(worker, lambda: get(task + '/status')['stage'] == 'awaiting_source_answer')
        pending = get(task + '/result')['result']['pending']
        original = get(CHAPTER)
        history = get(CHAPTER + '/history')
        change = dict(raw_text='渡口已空。', expected_basis_version=original['basis_version'])
        for status, body in [
            (409, dict(change, expected_basis_version='expired')),
            (422, dict(change, source_classifications=[dict(id='bad', start=0, end=2, excerpt='林渡', category='剧情正文')])),
        ]:
            key = str(uuid4())
            assert client.patch(CHAPTER, json=dict(body, request_id=key)).status_code == status
            assert get(CHAPTER + '/receipts/' + key) is None
            assert get(CHAPTER) == original and get(CHAPTER + '/history') == history
            assert get(task + '/result')['result']['pending'] == pending
        key = str(uuid4())
        client.patch(CHAPTER, json=dict(change, request_id=key)).raise_for_status()
        assert get(CHAPTER)['raw_text'] == get(CHAPTER + '/receipts/' + key)['raw_text'] == change['raw_text']
        latest, *older = get(CHAPTER + '/history')
        assert latest['raw_text'] == change['raw_text'] and older == history
        result = get(task + '/result')
        assert result['error_code'] == 'source_invalidated' and 'pending' not in result['result']
        assert len(requests) == 1
