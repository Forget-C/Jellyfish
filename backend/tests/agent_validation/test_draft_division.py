"""从草稿受理到确认，比较完整分类和局部缺口。"""
from contextlib import closing
from hashlib import sha256
import json
import os
import signal
import sqlite3
from threading import Event
from time import monotonic

import pytest

from .controlled import BACKEND, CHAPTER, provider, task_cap, wait_for, workload
from .handover import passage
from .test_admission import MODEL, execute
from .test_first_read import call
from .shooting_baseline import DRAFT, rss, stream_provider


RESUME = {
    'spent': ('return-6', 6),
    'unsent': ('source-unsent', 0),
    'unknown': ('division-unrecorded', 1),
    'reset': ('call-2', 1),
    'edited': ('call-2', 1),
    'received': ('return-1', 1),
    'classified': ('call-2', 1),
    'divided': ('return-2', 2),
    'withdrawn': ('call-2', 1),
}


def source_gap(missing):
    raw = '第一章\n雨🌧。\n雨🌧。\n勿航拍。'
    classes = [dict(id=str(i), start=start, end=end, excerpt=raw[start:end], category=kind)
               for i, (start, end, kind) in enumerate([
                   (0, 3, '文档信息'), (4, 11, '剧情正文'), (12, 16, '拍摄要求')])]
    if missing:
        classes.pop(1)
    return raw, classes


def test_chapter_update_searches_same_division_gap():
    """相同原文及手工分类由章节更新独立提交，核对真正交付的范围与检索。"""
    assert not (BACKEND / '.env').exists()
    raw, classes = source_gap(True)
    answer = dict(classifications=[passage(raw[4:11], '下雨')])
    replies = iter([([call('weather', query='雨🌧。')], 'tool_calls'), (json.dumps(answer), 'stop')])
    with workload(replies, provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, source_classifications=classes,
                                        expected_basis_version=read()['basis_version'])).raise_for_status()
        body = dict(scope='update', request_id='gap', spans=[dict(start=4, end=11)],
                    basis_version=read()['basis_version'])
        result = execute(client, launch(), client.post(CHAPTER + '/analysis/tasks', json=body))
        assert result['status'] == 'succeeded', result.get('error')
        print(result['task_id'], result['result']['goal'])
        first, searched = receipts
        data = json.loads(first['request']['messages'][-1]['content'])
        assert (data['raw_text'], data['segment_start']) == (raw[4:11], 4)
        feedback = searched['request']['messages'][-1]
        assert feedback['tool_call_id'] == 'weather'
        assert [m['start'] for m in json.loads(feedback['content'])['matches']] == [4, 8]
        assert [row['excerpt'] for row in read()['source_classifications']] == ['第一章', raw[4:11], '勿航拍。']


@pytest.mark.parametrize('case', [
    *RESUME, 'takeover', 'late', 'complete', 'gap', 'lookup', 'sixth', 'limited', 'division_limited',
    'last_tool', 'unsupported', 'reserve', 'exhausted', 'outside', 'partial',
])
def test_classified_draft_reuses_submission_and_adopts_without_call(case):
    missing = case != 'complete'
    cap = {'last_tool': 1, 'reserve': 1, 'exhausted': 0}.get(case)
    assert not (BACKEND / '.env').exists()
    raw, classes = source_gap(missing)
    body = dict(stage='division', revision=0, scenes=[], source_version=sha256(raw.encode()).hexdigest())
    draft = DRAFT.replace('/analysis?', '?')

    release = Event()

    queries = iter(['雨🌧。', '雨🌧', '🌧。', '雨', '🌧'])

    def answer(request):
        if case == 'late':
            assert release.wait(40)
        if (case == 'limited' and len(receipts) == 1) or (case == 'division_limited' and len(receipts) == 2):
            return 429
        last = request['messages'][-1]
        if last['role'] == 'tool' or 'raw_text' in json.loads(last['content']):
            if case in ('lookup', 'last_tool') and last['role'] != 'tool':
                return [call('weather', query='雨🌧。')]
            if case in ('sixth', 'spent') and (query := next(queries, None)):
                return [call(query, query=query)]
            if case == 'spent':
                return [call('extra', query='。')]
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
            if case in RESUME:
                point, received = RESUME[case]
                assert launch(interrupt=point).wait(timeout=45) == 81
                assert len(receipts) == received
                assert get(DRAFT)['task_id'] == task
            if case in ('edited', 'reset'):
                client.patch(CHAPTER, json=dict(raw_text='新稿。', expected_basis_version=before['basis_version'])).raise_for_status()
                before = get(CHAPTER)
                if case == 'reset':
                    updated = dict(body, revision=1, source_version=sha256('新稿。'.encode()).hexdigest())
                    client.put(draft, json=updated).raise_for_status()
            old = None
            try:
                if case in ('takeover', 'late'):
                    old = launch(interrupt=case)
                    if case == 'takeover':
                        wait_for(old, lambda: os.waitpid(old.pid, os.WNOHANG | os.WUNTRACED)[0])
                    else:
                        wait_for(old, lambda: len(receipts) == 1)
                worker = launch(interrupt='withdrawn' if case == 'withdrawn' else None)
                path = '/api/v1/film/tasks/' + task
                wait_for(worker, lambda: get(path + '/status')['status'] in {'succeeded', 'failed', 'cancelled'})
                result = get(path + '/result')
                opened = get(DRAFT)
            finally:
                release.set()
                if old:
                    old.send_signal(signal.SIGCONT)
                    assert old.wait(timeout=20) == 82
            if old:
                assert get(path + '/result') == result
                assert get(DRAFT) == opened
            stats = db.execute('SELECT count(*), max(progress), max(interaction) FROM changes WHERE task=?',
                               (task,)).fetchone()
            print(task, round(monotonic() - start, 3), rss(worker.pid), rss(launch.api_pid), stats,
                  result.get('usage'), result.get('error'), len(receipts), flush=True)
        after = get(CHAPTER)
        for field in ('source_classifications', 'understanding', 'basis_version'):
            assert after[field] == before[field]
        if case in ('unknown', 'late'):
            assert result['error_code'] == 'chapter_request_unknown', result
            assert result['usage']['plan']['requests'] == 1 and len(receipts) == 1
            assert not opened['candidates'] and not opened['retry_reuses_analysis']
            retry = dict(body, revision=1)
            assert client.post(DRAFT, json=retry).status_code == 409
            if case == 'unknown':
                authorized = DRAFT + '&accept_duplicate_charge_for=' + task
                child = client.post(authorized, json=retry).raise_for_status().json()['data']['task_id']
                assert child != task
                status = '/api/v1/film/tasks/' + child
                wait_for(worker, lambda: get(status + '/status')['status'] in {'succeeded', 'failed'})
                assert get(status + '/result')['status'] == 'succeeded'
                assert len(get(DRAFT)['candidates']) == 2 and len(receipts) == 3
                assert '模型请求 2/6' in receipts[-1]['request']['messages'][0]['content']
                assert get(path + '/result')['status'] == 'failed'
            return
        if case == 'reset':
            assert len(receipts) == 1 and result['status'] == 'failed', result
            assert opened is None and get(draft)['raw_text'] == '新稿。'
            return
        if case == 'withdrawn':
            assert result['error_code'] == 'task_access_denied', result
            assert not opened['candidates'] and len(receipts) == 1
            return
        if case in ('limited', 'division_limited'):
            completed = case == 'division_limited'
            assert result['status'] == 'failed' and not opened['candidates']
            assert opened['retry_reuses_analysis'] == completed
            assert len(receipts) == result['usage']['plan']['requests'] == 1 + completed
            child = client.post(DRAFT, json=dict(body, revision=1)).raise_for_status().json()['data']['task_id']
            status = '/api/v1/film/tasks/' + child
            wait_for(worker, lambda: get(status + '/status')['status'] in {'succeeded', 'failed'})
            assert get(status + '/result')['status'] == 'succeeded'
            assert [row['http'] for row in receipts] == ([200, 429, 200] if completed else [429, 200, 200])
            bodies = [json.loads(row['request']['messages'][-1]['content']) for row in receipts]
            assert ['raw_text' in item for item in bodies] == [True, not completed, False]
            assert '模型请求 2/6' in receipts[-1]['request']['messages'][0]['content']
            assert len(get(DRAFT)['candidates']) == 2
            original = get(path + '/result')
            assert original['status'] == 'failed' and original['error'] == result['error']
            assert original['usage']['stages'] == result['usage']['stages']
            assert original['usage']['plan']['requests'] == 3
            return
        if case in ('sixth', 'spent'):
            assert len(receipts) == result['usage']['plan']['requests'] == 6
            assert result['usage']['plan']['tools'] == 5
            assert receipts[-1]['request']['messages'][-1]['role'] == 'tool'
            assert '模型请求 5/6' in receipts[-1]['request']['messages'][0]['content']
            assert '/180 秒' in receipts[-1]['request']['messages'][0]['content']
            if case == 'spent':
                assert not opened['retry_reuses_analysis'] and not opened['candidates']
                assert result['status'] == 'failed'
                return
            assert result['status'] == 'failed' and '次数已达上限' in result['error']
            assert opened['retry_reuses_analysis'] and not opened['candidates']
            return
        if case in ('last_tool', 'reserve', 'exhausted', 'outside', 'partial'):
            assert result['status'] == 'failed' and result['error'], result
            assert not opened['candidates']
            assert len(receipts) == int(case in ('outside', 'partial', 'last_tool', 'reserve'))
            reason = {'reserve': '次数已达上限', 'last_tool': '次数已达上限', 'exhausted': '次数已达上限',
                      'partial': '[[7, 11]]', 'outside': '未能完整对应原文'}
            assert reason[case] in result['error']
            if case == 'reserve':
                assert opened['retry_reuses_analysis']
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
