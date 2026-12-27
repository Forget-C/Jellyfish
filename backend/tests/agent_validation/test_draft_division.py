"""完整分类下从草稿受理到确认，不需要章节补分析。"""
from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from time import monotonic

from .controlled import BACKEND, CHAPTER, wait_for, workload
from .shooting_baseline import DRAFT, rss, stream_provider


def test_classified_draft_reuses_submission_and_adopts_without_call():
    assert not (BACKEND / '.env').exists()
    raw = '第一章\n雨🌧。\n雨🌧。\n勿航拍。'
    classes = [dict(id=str(i), start=start, end=end, excerpt=raw[start:end], category=kind)
               for i, (start, end, kind) in enumerate([
                   (0, 3, '文档信息'), (4, 11, '剧情正文'), (12, 16, '拍摄要求')])]
    body = dict(stage='division', revision=0, scenes=[], source_version=sha256(raw.encode()).hexdigest())
    draft = DRAFT.replace('/analysis?', '?')

    def answer(request):
        return json.dumps(dict(
            scenes=[dict(title='雨一', excerpt='雨🌧。', purpose='开场'),
                    dict(title='雨二', excerpt='雨🌧。', purpose='收尾', predecessor_number=1,
                         continuity_reason='雨势延续')],
            source_notes=[dict(excerpt='勿航拍。', category='shooting')]), ensure_ascii=False)

    with workload(answer, provider_handler=stream_provider) as (client, database, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        patch = dict(raw_text=raw, source_classifications=classes, expected_basis_version=get(CHAPTER)['basis_version'])
        client.patch(CHAPTER, json=patch).raise_for_status()
        with closing(sqlite3.connect(database)) as db:
            db.executescript("""
                CREATE TABLE changes(task TEXT, progress INTEGER, interaction INTEGER);
                CREATE TRIGGER count_updates AFTER UPDATE ON tasks BEGIN
                  INSERT INTO changes VALUES(new.id, length(cast(new.execution_progress AS blob)),
                                              length(cast(new.storyboard_interaction AS blob)));
                END;
            """)
            start = monotonic()
            task = client.post(DRAFT, json=body).raise_for_status().json()['data']['task_id']
            replay = client.post(DRAFT, json=body).raise_for_status().json()['data']
            assert replay['reused'] and replay['task_id'] == task
            assert client.post(DRAFT, json=dict(body, name='另一稿')).status_code == 409
            assert client.post(DRAFT, json=dict(body, source_version=sha256(b'other').hexdigest())).status_code == 409
            worker = launch()
            path = '/api/v1/film/tasks/' + task
            wait_for(worker, lambda: get(path + '/status')['status'] in {'succeeded', 'failed', 'cancelled'})
            result = get(path + '/result')
            opened = get(DRAFT)
            stats = db.execute('SELECT count(*), max(progress), max(interaction) FROM changes WHERE task=?',
                               (task,)).fetchone()
            print(task, round(monotonic() - start, 3), rss(worker.pid), rss(launch.api_pid), stats,
                  result.get('usage'), result.get('error'), len(receipts), flush=True)
        assert result['status'] == 'succeeded', result
        entry, = receipts
        request = entry['request']
        encoded = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
        print(entry['size'], request['model'], len(encoded), flush=True)
        assert request['model'] == 'gpt-4o'
        assert result['usage']['plan']['requests'] == 1
        assert result['usage']['plan']['estimated_input'] == len(encoded)
        assert '模型请求 0/6' in request['messages'][0]['content']
        assert '/180 秒' in request['messages'][0]['content']
        payload = json.loads(request['messages'][-1]['content'])
        assert payload['script_text'] == raw
        assert [r['excerpt'] for r in payload['understanding']['classifications']] == ['第一章', '雨🌧。\n雨🌧。', '勿航拍。']
        first, second = opened['candidates']
        assert first['span'] == dict(start=4, end=7)
        assert second['span'] == dict(start=8, end=11)
        assert second['predecessor_id'] == first['id']
        assert [(n['span'], n['category']) for n in opened['source_notes']] == [
            (dict(start=0, end=3), 'production'), (dict(start=12, end=16), 'shooting')]
        confirmation = dict(body, revision=1, stage='configure', confirmed_analysis_id=task,
                            scenes=opened['candidates'], source_notes=opened['source_notes'])
        client.put(draft, json=confirmation).raise_for_status()
        assert get(draft)['scenes'] == opened['candidates']
        assert len(receipts) == 1
