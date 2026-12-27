"""从草稿受理到确认，比较完整分类和局部缺口。"""
from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from time import monotonic

import pytest

from .controlled import BACKEND, CHAPTER, task_cap, wait_for, workload
from .test_admission import MODEL
from .test_first_read import call
from .shooting_baseline import DRAFT, rss, stream_provider


@pytest.mark.parametrize('case', ['complete', 'gap', 'lookup', 'last_tool', 'unsupported', 'reserve', 'exhausted', 'outside', 'partial'])
def test_classified_draft_reuses_submission_and_adopts_without_call(case):
    missing = case != 'complete'
    cap = {'last_tool': 2, 'reserve': 1, 'exhausted': 0}.get(case)
    assert not (BACKEND / '.env').exists()
    raw = '第一章\n雨🌧。\n雨🌧。\n勿航拍。'
    classes = [dict(id=str(i), start=start, end=end, excerpt=raw[start:end], category=kind)
               for i, (start, end, kind) in enumerate([
                   (0, 3, '文档信息'), (4, 11, '剧情正文'), (12, 16, '拍摄要求')])]
    if missing:
        classes.pop(1)
    body = dict(stage='division', revision=0, scenes=[], source_version=sha256(raw.encode()).hexdigest())
    draft = DRAFT.replace('/analysis?', '?')

    def answer(request):
        last = request['messages'][-1]
        if last['role'] == 'tool' or 'raw_text' in json.loads(last['content']):
            if case in ('lookup', 'last_tool') and last['role'] != 'tool':
                return [call('weather', query='雨🌧。')]
            if case == 'outside':
                return json.dumps(dict(classifications=[dict(start=0, category='剧情正文', excerpt=raw[:3])]))
            if case == 'partial':
                return json.dumps(dict(classifications=[dict(start=4, category='剧情正文', excerpt=raw[4:7])]))
            return json.dumps(dict(classifications=[dict(start=4, category='剧情正文', excerpt=raw[4:11])]))
        return json.dumps(dict(
            scenes=[dict(title='雨一', excerpt='雨🌧。', purpose='开场'),
                    dict(title='雨二', excerpt='雨🌧。', purpose='收尾', predecessor_number=1,
                         continuity_reason='雨势延续')],
            source_notes=[dict(excerpt='勿航拍。', category='shooting')]), ensure_ascii=False)

    with workload(answer, worker_env=task_cap(cap), provider_handler=stream_provider) as (client, database, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        patch = dict(raw_text=raw, source_classifications=classes, expected_basis_version=get(CHAPTER)['basis_version'])
        client.patch(CHAPTER, json=patch).raise_for_status()
        if case == 'unsupported':
            client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))).raise_for_status()
        before = get(CHAPTER)
        with closing(sqlite3.connect(database)) as db:
            db.executescript("""
                CREATE TABLE changes(task TEXT, progress INTEGER, interaction INTEGER);
                CREATE TRIGGER count_updates AFTER UPDATE ON tasks BEGIN
                  INSERT INTO changes VALUES(new.id, length(cast(new.execution_progress AS blob)),
                                              length(cast(new.storyboard_interaction AS blob)));
                END;
            """)
            start = monotonic()
            accepted = client.post(DRAFT, json=body)
            if case == 'unsupported':
                assert accepted.status_code == 400 and '工具' in accepted.text, accepted.text
                assert not receipts and before == get(CHAPTER)
                return
            task = accepted.raise_for_status().json()['data']['task_id']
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
        after = get(CHAPTER)
        for field in ('source_classifications', 'understanding', 'basis_version'):
            assert after[field] == before[field]
        if case in ('last_tool', 'reserve', 'exhausted', 'outside', 'partial'):
            assert result['status'] == 'failed' and result['error'], result
            assert not opened['candidates']
            assert len(receipts) == int(case in ('outside', 'partial', 'last_tool'))
            reason = {'reserve': '保留一次请求', 'last_tool': '保留一次请求', 'exhausted': '次数已达上限',
                      'partial': '[[7, 11]]', 'outside': '未能完整对应原文'}
            assert reason[case] in result['error']
            if case == 'last_tool':
                assert result['usage']['plan']['tools'] == 0
            return
        assert result['status'] == 'succeeded', result
        if case == 'lookup':
            feedback = receipts[1]['request']['messages'][-1]
            assert feedback['tool_call_id'] == 'weather'
            assert [m['start'] for m in json.loads(feedback['content'])['matches']] == [4, 8]
            assert result['usage']['plan']['tools'] == 1
        assert len(receipts) == 1 + missing + (case == 'lookup')
        if missing:
            first = receipts[0]['request']
            data = json.loads(first['messages'][-1]['content'])
            assert (data['raw_text'], data['segment_start']) == (raw[4:11], 4)
            assert '勿航拍' not in str(data) and '第一章' not in str(data)
            assert first['model'] == 'gpt-4o' and first['tools']
            assert 'mentions' not in first['messages'][0]['content']
        entry = receipts[-1]
        request = entry['request']
        encoded = json.dumps(request, ensure_ascii=False, separators=(',', ':')).encode()
        print(entry['size'], request['model'], len(encoded), flush=True)
        assert request['model'] == 'gpt-4o'
        assert result['usage']['plan']['requests'] == len(receipts)
        assert result['usage']['plan']['estimated_input'] == sum(r['size'] for r in receipts)
        assert f'模型请求 {len(receipts) - 1}/6' in request['messages'][0]['content']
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
        assert len(receipts) == 1 + missing + (case == 'lookup')
