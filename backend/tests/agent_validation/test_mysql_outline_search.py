"""T20、T22、T28。每次使用一个全新的回环 MySQL 库。"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from time import monotonic, sleep
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import create_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from .controlled import CHAPTER
from .test_fact_batches import facts_task

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
CHAPTERS = '/api/v1/studio/chapters'


def blocked_save(client, body, check, *, lose=False):
    """只用行锁安排时序。确认正式保存已在等待后，放锁前读列表和历史。"""
    url = isolated_mysql_url(os.environ[TARGET_ENV])
    engine = create_engine(url.set(drivername='mysql+pymysql'))
    try:
        with ThreadPoolExecutor(1) as pool:
            with engine.connect() as gate:
                gate.exec_driver_sql("SELECT id FROM chapters WHERE id='chapter' FOR UPDATE")
                request = pool.submit(client.patch, CHAPTER, json=body, timeout=3 if lose else 10)
                deadline = monotonic() + 4
                while monotonic() < deadline:
                    processes = gate.exec_driver_sql('SHOW FULL PROCESSLIST').mappings()
                    waiting = [row['Id'] for row in processes if 'FOR UPDATE' in (row['Info'] or '')
                               and "chapters" in row['Info'] and "'chapter'" in row['Info']]
                    if waiting:
                        break
                    assert not request.done(), request.result().text
                    sleep(.01)
                assert waiting
                check()
                assert not request.done()
                if lose:
                    with pytest.raises(httpx.ReadTimeout):
                        request.result()
            if not lose:
                return request.result().raise_for_status().json()['data']
    finally:
        engine.dispose()


def test_search_during_save():
    client = None

    def prepare(api, chapter):
        nonlocal client
        client = api
        client.patch(CHAPTER, json=dict(summary='旧摘要', expected_basis_version=chapter['basis_version'])).raise_for_status()

        api.post('/api/v1/studio/projects', json=dict(id='other', name='异项目', style='真人都市')).raise_for_status()
        for index, project in [(2, 'project'), (3, 'project'), (1, 'other')]:
            api.post(CHAPTERS, json=dict(id=project + str(index), project_id=project, index=index,
                                        title='旁章', summary='灯光对照')).raise_for_status()

    def history():
        return client.get(CHAPTER + '/history').raise_for_status().json()['data']

    def pages(summary):
        # 同项目另两章固定命中，正式大纲切换时总页数和各页身份随之改变。
        expected = [('project2', '灯光对照', False), ('project3', '灯光对照', False)]
        if summary == '灯光乍现。':
            expected.insert(0, ('chapter', summary, True))
        plain = client.get(CHAPTERS, params=dict(project_id='project')).raise_for_status().json()['data']
        assert plain['pagination']['total'] == 3
        assert [(item['id'], item['summary']) for item in plain['items']] == [
            ('chapter', summary), ('project2', '灯光对照'), ('project3', '灯光对照')]
        for project, rows in [('project', expected), ('other', [('other1', '灯光对照', False)])]:
            for page, row in enumerate(rows, 1):
                params = dict(project_id=project, q='灯光', page_size=1, page=page)
                result = client.get(CHAPTERS, params=params).raise_for_status().json()['data']
                assert result['pagination'] == dict(page=page, page_size=1, total=len(rows), max_page=len(rows))
                item, = result['items']
                assert (item['id'], item['summary'], item['summary_from_outline']) == row

    def search(word):
        result = client.get(CHAPTERS, params=dict(project_id='project', q=word)).raise_for_status().json()['data']
        assert result['pagination']['total'] == len(result['items'])
        return [(c['id'], c['summary']) for c in result['items']]

    raw = '阿旧出场。灯亮。门开。'
    with facts_task(raw, prepare=prepare, mysql=True) as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('灯亮'), event('门开')],
                                        no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])), 'stop'))
        assert analyze('story_facts')['status'] == 'succeeded'
        items = [dict(kind='未决线索', text='谁开灯？', events=[1]), dict(kind='未决线索', text='谁开门？', events=[2])]
        replies.append((json.dumps(dict(summary='灯光乍现。', events=[1], items=items,
                                        assessments=[dict(start=0, impact='无新增', reason='仅介绍人物')])), 'stop'))
        original = analyze('outline')['result']['outline']
        records = history()
        assert len(records) == 2
        pages('旧摘要')
        assert search('旧摘要') == [('chapter', '旧摘要')]
        assert not search('乍现')
        client.patch(CHAPTER, json=dict(request_id=str(uuid4()), expected_basis_version=read()['basis_version'])).raise_for_status()
        assert search('乍现') == [('chapter', '灯光乍现。')]
        assert history()[1:] == records
        assert not search('旧摘要')
        assert read()['summary_from_outline']
        first = history()
        before = read()
        edit = dict(original=original, summary='屋内明亮。', items=['谁开灯？', '谁开门？'])
        body = dict(request_id=str(uuid4()), expected_basis_version=before['basis_version'], outline_edit=edit)

        def current():
            assert search('乍现') == [('chapter', '灯光乍现。')]
            assert not search('屋内')
            pages('灯光乍现。')
            assert read() == before and history() == first

        blocked_save(client, body, current, lose=True)
        deadline = monotonic() + 5
        while monotonic() < deadline:
            receipt = client.get(CHAPTER + '/receipts/' + body['request_id']).raise_for_status().json()['data']
            if receipt:
                break
            sleep(.05)
        assert receipt and receipt['summary'] == '屋内明亮。'
        assert search('屋内') == [('chapter', '屋内明亮。')]
        assert not search('乍现')
        second = history()
        assert second[1:] == first
        assert read()['summary'] == receipt['summary']
        assert client.patch(CHAPTER, json=body).raise_for_status().json()['data'] == receipt
        assert history() == second
        assert client.patch(CHAPTER, json=dict(body, title='不同意图')).status_code == 409
        assert client.patch(CHAPTER, json=dict(body, request_id=str(uuid4()))).status_code == 409

        def unchanged():
            pages('屋内明亮。')
            assert read()['summary_from_outline']
            assert history() == second and read()['summary'] == '屋内明亮。'
            assert search('屋内') == [('chapter', '屋内明亮。')]
            assert not search('乍现')

        draft = client.get(f"{CHAPTER}/history/{first[0]['id']}/draft", params=dict(project_id="project")).raise_for_status().json()['data']
        assert draft['understanding'] == first[0]['understanding']
        unchanged()
        restore = dict(request_id=str(uuid4()), expected_basis_version=read()['basis_version'],
                       restore_record_id=first[0]['id'])
        restored = blocked_save(client, restore, unchanged)
        assert restored['understanding'] == first[0]['understanding']
        assert history()[1:] == second
        assert read()['summary'] == '灯光乍现。'
        assert search('乍现') == [('chapter', '灯光乍现。')]
        assert not search('屋内')
        pages('灯光乍现。')
        for raw_text, summary in [('阿旧出场。灯亮。', '灯光乍现。'), ('阿旧出场。灯灭。', '')]:
            previous = history()
            response = client.patch(CHAPTER, json=dict(request_id=str(uuid4()), raw_text=raw_text,
                                                       expected_basis_version=read()['basis_version']))
            response.raise_for_status()
            assert history()[1:] == previous
            chapter = read()
            assert chapter['raw_text'] == raw_text
            assert chapter['summary'] == summary and chapter['summary_from_outline'] == bool(summary)
            assert search('乍现') == ([('chapter', summary)] if summary else [])
            assert not search('旧摘要') and not search('屋内')
            assert search('章节') == [('chapter', summary)]
            pages(summary)
            outline = chapter['understanding']['outline']
            assert outline['items'][1]['needs_review']
            assert bool(outline.get('needs_review')) == (not summary)
        assert len(history()) == 7 and len(receipts) == 4
