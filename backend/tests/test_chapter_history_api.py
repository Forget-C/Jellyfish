"""通过章节正式保存和只读历史接口验收。"""
from tests.directing.test_api import client_for
from tests.directing.test_store import database

CHAPTERS = '/api/v1/studio/chapters'


async def test_creation_archives_saved_content(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as api:
        created = await api.post(CHAPTERS, json={
            'id': 'new', 'project_id': 'p1', 'index': 2, 'title': '夜行',
            'raw_text': '弟弟夜里过桥', 'condensed_text': '过桥',
            'source_explanations': [{'id': 'one', 'text': '桥已封闭', 'source_version': ''}]})
        assert created.status_code == 201, created.text
        response = await api.get(CHAPTERS + '/new/history')
        assert response.status_code == 200, response.text
        record, = response.json()['data']
        assert record['saved_at']
        assert record['title'] == '夜行'
        assert record['raw_text'] == '弟弟夜里过桥'
        assert record['condensed_text'] == '过桥'
        assert record['source_explanations'] == created.json()['data']['source_explanations']
        assert record['understanding'] is None
        assert record['manual_decisions'] == []


async def test_first_change_preserves_original_and_repeat_saves_do_not_duplicate(tmp_path):
    path = CHAPTERS + '/ch1'
    async with database(tmp_path) as sessions:
        async with client_for(sessions) as api:
            assert (await api.patch(path, json={'title': '借钱', 'source_explanations': []})).status_code == 200
            assert (await api.get(path + '/history')).json()['data'] == []
            for title in ['离店', '离店', '回家']:
                assert (await api.patch(path, json={'title': title})).status_code == 200
        async with client_for(sessions) as api:
            records = (await api.get(path + '/history')).json()['data']
            assert [r['title'] for r in records] == ['回家', '离店', '借钱']
            assert records[-1]['raw_text'] == '兄弟在店中交谈'
            assert records[-1]['understanding'] is None
            assert (await api.get(CHAPTERS + '/ch2/history')).json()['data'] == []
