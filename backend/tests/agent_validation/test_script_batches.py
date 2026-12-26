"""经公开任务核对分批转换，准备身份与转换使用同一隔离章。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER, provider
from .test_admission import execute


def setup_script(client, worker, raw):
    """从正式原文启动全文身份分析，再保存本章分析。"""
    def read():
        return client.get(CHAPTER).raise_for_status().json()['data']

    def save(**data):
        client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], **data)).raise_for_status()

    save(raw_text=raw)
    accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(
        request_id=str(uuid4()), scope='identity_reading', basis_version=read()['basis_version']))
    identity = execute(client, worker, accepted)
    assert identity['status'] == 'succeeded' and identity['result']['identity_reading']['complete'], identity
    save(raw_text=raw)
    before = read()
    assert not before['understanding_unsaved']
    body = dict(scope='script', request_id=str(uuid4()), basis_version=before['basis_version'],
                spans=[dict(start=0, end=len(raw))],
                followup=dict(task_id=identity['task_id'], intent='reanalyze_with_new_budget'))
    return read, body


def roster(raw):
    return json.dumps(dict(identities=[], empty=[
        dict(unit=i, excerpt=text, reason='只有环境') for i, text in enumerate(raw.splitlines(), 1)])), 'stop'


def plan(*lines):
    return json.dumps(dict(parts=[dict(excerpt=text, kind='action') for text in lines])), 'stop'


def convert(raw, answers):
    assert not (BACKEND / '.env').exists()
    replies = [roster(raw), *answers]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=provider) as (client, _, receipts, launch):
        worker = launch()
        read, body = setup_script(client, worker, raw)
        before = read()
        history = client.get(CHAPTER + '/history').json()
        task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=body))
        assert read() == before and client.get(CHAPTER + '/history').json() == history
        assert task['status'] == 'succeeded', task['error']
        result = task['result']
        assert not result['applied']
        print(task['task_id'], result['budget']['task']['used'])
        assert result['budget']['task']['used']['requests'] == len(receipts) - 1
        return result, [r['request'] for r in receipts[1:]]


def test_independent_scenes_do_not_forward_previous_expression():
    scenes = ['场1 山顶\n雪停。', '场2 独立情境 海边\n潮涨。', '场3 独立情境 庭院\n花开。']
    raw = '\n'.join(scenes)
    result, requests = convert(raw, [plan('雪停。'), plan('潮涨。'), plan('花开。')])
    assert [json.loads(r['messages'][1]['content'])['raw_text'] for r in requests] == scenes
    assert '雪停' not in json.dumps(requests[1:], ensure_ascii=False)
    assert [s['items'][0]['text'] for s in result['script_candidate']['scenes']] == ['雪停。', '潮涨。', '花开。']


def test_gap_repair_only_sees_missing_line_and_rechecks_both_directions():
    from .test_owner_correction import call, feedback

    raw = '场1 山顶\n动作：雪停。\n场2 独立情境 海边\n潮涨。\n钟响。\n天晴。'
    result, requests = convert(raw, [
        plan('潮涨。', '天晴。'), (call('search_source', query='钟响'), 'tool_calls'), plan('钟响。')])
    repair = json.loads(requests[1]['messages'][1]['content'])
    start = raw.index('钟响')
    assert repair['raw_text'] == '钟响。' and repair['feedback']['start'] == start
    hit, = feedback(requests[2], 'search_source')['matches']
    assert hit['start'] == start and hit['context'] == '钟响。'
    assert result['budget']['task']['used']['corrections'] == 1
    assert 'script_waits' not in result
    candidate = result['script_candidate']
    items = candidate['scenes'][1]['items']
    assert [row['text'] for row in items] == ['潮涨。', '钟响。', '天晴。']
    links = candidate['conversion']['links']
    link, = [link for link in links if link['target'] == items[1]['id']]
    assert (link['start'], link['end'], link['excerpt']) == (start, start + 3, '钟响。')
    assert [l['target'] for l in links if l['start'] == start] == [items[1]['id']]
    assert result['script_batches'][-1]['state'] == 'repaired'


def test_no_progress_and_new_fault_preserve_other_rows_and_never_adopt():
    raw = '场1 山顶\n雪停。\n松动。\n场2 独立情境 海边\n潮涨。'
    for reply, state in [(plan(), 'no_progress'), (plan('松动。', '潮涨。'), 'repair_rejected')]:
        result, requests = convert(raw, [plan('雪停。'), reply, plan('潮涨。')])
        assert len(requests) == 3
        log = result['script_batches'][0]
        assert log['state'] == state and log['first']['parts'][0]['excerpt'] == '雪停。'
        assert log['remaining'] and not result['goal']['complete']
        wait, = result['script_waits']
        assert wait['excerpt'] == '松动。'
        assert [i['text'] for s in result['script_candidate']['scenes'] for i in s['items']] == ['雪停。', '潮涨。']


def test_wrong_reference_and_semantic_loss_are_local():
    raw = '场1 山顶\n动作：雪停。\n场2 独立情境 海边\n海边并未响起钟声。'
    excerpt = '海边并未响起钟声。'
    for attrs in [dict(location='山顶'), dict(knowledge='响起钟声')]:
        initial = dict(excerpt=excerpt, kind='description', **attrs)
        fixed = dict(excerpt=excerpt, kind='description', knowledge='并未响起钟声', location='海边',
                     location_start=raw.index(excerpt) + 1)
        result, requests = convert(raw, [(json.dumps(dict(parts=[p])), 'stop') for p in [initial, fixed]])
        assert len(requests) == 2
        assert result['script_batches'][1]['state'] == 'repaired'
        item = result['script_candidate']['scenes'][1]['items'][0]
        assert item['attributes']['knowledge'] == '并未响起钟声'
        assert result['script_repairs'][0]['corrected'] == raw.index(excerpt)


def test_creator_decides_boundary_while_next_scene_continues():
    raw = '场1 山顶\n动作：雪停。\n门响。\n场2 独立情境 海边\n潮涨。'
    part = dict(excerpt='门响。', kind='sound', boundary_question='需决定前场结束点')
    result, requests = convert(raw, [(json.dumps(dict(parts=[part])), 'stop'), plan('潮涨。')])
    assert len(requests) == 2
    assert not result['goal']['complete']
    assert result['script_waits'][0]['boundary_question'] == '需决定前场结束点'
    assert result['script_candidate']['scenes'][1]['items'][0]['text'] == '潮涨。'


def test_local_rule_exception_only_reopens_failed_table():
    raw = '场1 山顶\n动作：雪停。\n场2 独立情境 海边\n动作：潮涨。\n◆码头\n番;内容;长度\nB01;钟响;3秒\nB02;雨停;2秒'
    start = raw.index('◆')
    rule = dict(start=start, end=len(raw), title='◆', separator='~', note='※', indent=2,
                columns={'番': 'shot_number', '内容': 'action', '长度': 'duration'})
    result, requests = convert(raw, [(json.dumps(dict(parts=[], tables=[r])), 'stop')
                                     for r in (rule, dict(rule, separator=';'))])
    assert json.loads(requests[1]['messages'][1]['content'])['raw_text'] == raw[start:]
    assert result['goal']['complete']
    assert result['script_batches'][-1]['state'] == 'repaired'
    first, second, third = result['script_candidate']['scenes']
    assert [first['items'][0]['text'], second['items'][0]['text']] == ['雪停。', '潮涨。']
    assert [(i['text'], i['attributes']['duration']) for i in third['items']] == [('钟响', '3秒'), ('雨停', '2秒')]


def test_unrelated_ordinary_headings_and_two_empty_searches_stop():
    from .test_owner_correction import call

    raw = '场1 山顶\n雪停。\n场2 海边\n潮涨。'
    miss = (call('search_source', query='邻场文字'), 'tool_calls')
    result, requests = convert(raw, [miss, miss, plan('潮涨。')])
    assert len(requests) == 3
    assert result['script_batches'][0]['state'] == 'no_progress'
    assert result['script_waits'][0]['excerpt'] == '雪停。'
    assert result['script_candidate']['scenes'][0]['heading'] == '海边'
    assert '雪停' not in json.dumps(requests[-1], ensure_ascii=False)
