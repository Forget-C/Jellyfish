"""用隔离的旧记录和两个公开会话核对主模型实收。"""

from contextlib import closing
import json
import sqlite3

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_compaction import ask, profile
from tests.agent_validation.lab_reply import _chat
from tests.simplification_baseline import workload


def test_only_complete_pairs_reach_the_next_request():
    cases = iter([('别处答复', 'stop'), ('有效答复', 'stop'), ('残缺正文', 'stop'), ('下一轮', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        _, other = _chat(client)
        session, url = _chat(client)
        ask(client, other, 0, '别处指令')
        ask(client, url, 0, '有效问题')
        ask(client, url, 1, '中断指令')
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_remove(payload, '$._execution_progress') "
                       "WHERE session_id=? AND role='user'", (session,))
            db.execute("UPDATE experiment_messages SET status='failed' WHERE session_id=? AND content='残缺正文'",
                       (session,))
            db.commit()
        for _ in range(2):
            history = client.get(url + '/snapshot').json()['data']['history']
            assert not history['active_turn']
            assert history['messages'][-1]['content'] == '残缺正文'
            assert history['messages'][-1]['status'] == 'failed'
        assert len(receipts) == 3
        ask(client, url, 2, '新问题')
        assert len(receipts) == 4
        messages = receipts[-1]['request']['messages']
        texts = [item['content'] for item in messages if item['role'] != 'system']
        assert texts == ['有效问题', '有效答复', '新问题']


def test_summary_must_cover_a_complete_turn_in_the_session():
    cases = iter([('原答复', 'stop'), ('新答复', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        ask(client, url, 0, '原问题')
        with closing(sqlite3.connect(database)) as db:
            stale = {'through': 99, 'summary': '失效摘要', 'file_ids': []}
            db.execute("UPDATE experiment_sessions SET compaction=? WHERE id=?", (json.dumps(stale), session))
            db.commit()
        ask(client, url, 1, '新问题')
        texts = [item['content'] for item in receipts[-1]['request']['messages'] if item['role'] != 'system']
        assert texts == ['原问题', '原答复', '新问题']


@pytest.mark.parametrize('value', ['"重复"', '[]', '{}'])
def test_duplicate_turn_numbers_keep_visible_records_but_start_fresh_context(value):
    cases = iter([('甲答', 'stop'), ('乙答', 'stop'), ('独立答复', 'stop'), ('续答', 'stop')])
    with workload(cases, provider_handler=provider) as (client, database, receipts, _):
        profile(database)
        session, url = _chat(client)
        ask(client, url, 0, '甲要求')
        ask(client, url, 1, '乙要求')
        with closing(sqlite3.connect(database)) as db:
            db.execute("UPDATE experiment_messages SET payload=json_set(payload, '$.turn_id', json(?)) "
                       "WHERE session_id=?", (value, session))
            db.commit()
        history = client.get(url + '/snapshot').json()['data']['history']['messages']
        assert [m['content'] for m in history] == ['甲要求', '甲答', '乙要求', '乙答']
        assert len(receipts) == 2
        ask(client, url, 2, '独立提问')
        ask(client, url, 3, '继续提问')
        for call, expected in zip(receipts[2:], [['独立提问'], ['独立提问', '独立答复', '继续提问']], strict=True):
            assert [m['content'] for m in call['request']['messages'] if m['role'] != 'system'] == expected
        assert client.get(url + '/snapshot').json()['data']['history']['messages'][:4] == history
