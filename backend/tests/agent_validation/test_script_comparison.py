"""F682。提供方只见本轮原文，独立核对表在实发以后使用。"""
import json
from time import perf_counter

import pytest

from app.services.structured_script.declared import declared_rows
from app.services.structured_script.mapping import map_script
from app.services.structured_script.structure import script_structure
from app.services.structured_script.verbatim import check_verbatim

from .controlled import analyze
from .handover import inputs

SOURCE = '场头：门外\n镜号|说话人|台词|时长\n01|甲|等3秒！|4.5秒\n02|乙|等3秒！|2秒'
SCREEN = '场头：庭院\n镜号|画面文字|时长\n01|12月25日|3秒'
PROSE = '风从内室卷到院外。'
RULE = dict(title='场头：', separator='|', note='※', indent=2,
            columns={'镜号': 'shot_number', '说话人': 'speaker', '台词': 'dialogue', '时长': 'duration'})
CAPTION = dict(RULE, columns={'镜号': 'shot_number', '画面文字': 'screen_text', '时长': 'duration'})


def test_standard_heading_has_the_same_origin_in_both_grammars():
    allowed = [(0, len(SOURCE))]
    known = script_structure(SOURCE, allowed=allowed)
    declared = declared_rows(SOURCE, dict(RULE, start=0, end=len(SOURCE)), allowed=allowed)
    assert declared == known
    assert declared[0].fields['heading'].span == (3, 5)
    assert declared[3].fields['speaker'].evidence.quote == '乙'


def tool(key, name, **args):
    return dict(type='function', id=key, function=dict(name=name, arguments=json.dumps(args)))


def respond(request):
    """受控直接抄录。按实收原文表头依次交付字段，故意将首条小数秒截短。"""
    text = json.loads(request['messages'][-1]['content'])['raw_text']
    rows = []
    offset = 0
    scene = 0
    for line in text.splitlines():
        if line.startswith('场头：'):
            scene += 1
            items = [('heading', line[3:])]
        elif line.startswith('镜号'):
            labels = line.replace('~', '|').split('|')
            offset += len(line)+1
            continue
        elif line[0].isdigit():
            names = dict(RULE['columns'], **CAPTION['columns'])
            items = [(names[k], v) for k, v in zip(labels, line.replace('~', '|').split('|'), strict=True)]
        else:
            items = [('action', line)]
        for name, value in items:
            start = offset + line.index(value)
            if name == 'duration' and '.' in value:
                value = value.split('.')[0] + '秒'
            rows.append([scene, offset, name, start, value])
        offset += len(line)+1
    return json.dumps(rows, ensure_ascii=False), [tool('verify', 'search_source', query='01|')]


def correction(request):
    """按回读的原行补交一处字段，不重抄全稿。"""
    feedback = json.loads(request['messages'][-1]['content'])
    match = feedback['matches'][0]
    query = match['excerpt']
    line = match['context'].split(query, 1)[1].splitlines()[0]
    value = line.split('|')[-1]
    start = match['end'] + len(line) - len(value)
    return json.dumps(dict(start=start, value=value)), [tool('method', 'load_source_method')]


def exercise(text, rounds):
    basis = inputs()
    basis.raw_text = text
    basis.authorized = [[0, len(text)]]
    answer = dict(classifications=[dict(excerpt=line, category='剧本结构') for line in text.splitlines()])
    with analyze(basis, answer, shared=True, extra_tools=('split_script_table',),
                 rounds=rounds, final_reply=lambda _: json.dumps(answer, ensure_ascii=False)) as run:
        assert run.result['status'] == 'succeeded'
        assert run.result['result']['goal']['complete']
        task = run.result['result']['budget']['task']
        assert task['used']['requests'] == len(run.requests)
        assert all(json.loads(next(m for m in r['messages'] if m['role'] == 'user')['content'])['raw_text'] == text
                   for r in run.requests)
        print('F682', run.result['task_id'], task['used'])
        return run.requests[-1]['messages']


def rules(request):
    text = json.loads(request['messages'][-1]['content'])['raw_text']
    start = text.rindex('场头')
    end = text.find('\n', text.rindex('01'))
    return [tool('a', 'split_script_table', rule=dict(RULE, start=0, end=start-1)),
            tool('b', 'split_script_table', rule=dict(CAPTION, start=start, end=len(text) if end < 0 else end))]


def supplement(request):
    """只补小说用途。表格发生换列时，仅重拆有问题的后段。"""
    text = json.loads(request['messages'][1]['content'])['raw_text']
    calls = [tool('method', 'load_source_method')]
    if '~' in text:
        failure = json.loads(request['messages'][-1]['content'])['rows']
        assert all(row['issue'] for row in failure)
        start = failure[0]['span'][0]
        rule = dict(CAPTION, start=start, end=len(text), separator='~')
        calls.append(tool('fixed', 'split_script_table', rule=rule, repair=start))
    if text.endswith('。'):
        start = text.rindex('\n')+1
        return json.dumps([2, start, 'action', start, text[start:]], ensure_ascii=False), calls
    return calls


def expected(case):
    """手工核对表。绝不放入提示、任务或提供方响应。"""
    fields = [
        [1, 0, 'heading', 3, '门外'],
        [1, 19, 'shot_number', 19, '01'], [1, 19, 'speaker', 22, '甲'],
        [1, 19, 'dialogue', 24, '等3秒！'], [1, 19, 'duration', 29, '4.5秒'],
        [1, 34, 'shot_number', 34, '02'], [1, 34, 'speaker', 37, '乙'],
        [1, 34, 'dialogue', 39, '等3秒！'], [1, 34, 'duration', 44, '2秒'],
        [2, 47, 'heading', 50, '庭院'],
        [2, 64, 'shot_number', 64, '01'], [2, 64, 'screen_text', 67, '12月25日'],
        [2, 64, 'duration', 74, '3秒'],
    ]
    if case == 'mixed':
        fields.append([2, 77, 'action', 77, '风从内室卷到院外。'])
    return fields


@pytest.mark.parametrize('case', ['standard', 'mixed', 'changed'])
@pytest.mark.parametrize('route', ['direct', 'declared', 'known'])
def test_routes(case, route):
    text = SOURCE + '\n' + (SCREEN.replace('|', '~') if case == 'changed' else SCREEN)
    if case == 'mixed':
        text += '\n' + PROSE
    if route == 'direct':
        rounds = [(respond, 'tool_calls'), (correction, 'tool_calls')]
    else:
        rounds = [(rules if route == 'declared' else [tool('old', 'split_script_table')], 'tool_calls'),
                  (supplement if route == 'declared' or case == 'mixed' else
                   [tool('method', 'load_source_method')], 'tool_calls')]
    messages = exercise(text, rounds)
    drafts = [json.loads(m['content']) for m in messages if m['role'] == 'assistant' and m.get('content')]
    replies = {m['tool_call_id']: json.loads(m['content']) for m in messages
               if m['role'] == 'tool' and m['tool_call_id'] != 'method'}
    truth = expected(case)
    if route == 'direct':
        first, patch = drafts
        assert [row for row in first if text[row[3]:row[3]+len(row[4])] != row[4]] == [
            [1, 19, 'duration', 29, '4秒']]
        actual = [[*r[:4], patch['value']] if r[3] == patch['start'] else r for r in first]
    else:
        groups = [replies['old']] if route == 'known' else [replies['a'], replies.get('fixed', replies['b'])]
        actual = []
        for scene, group in enumerate(groups, 1):
            for row in group['rows']:
                if row['issue']:
                    assert case != 'standard' and route == 'known'
                for name, item in row['fields'].items():
                    a, b = item['span']
                    assert item['quote'] == text[a:b]
                    actual.append([scene if route == 'declared' else row['scene'], row['span'][0],
                                   name, a, item['quote']])
        actual.extend(drafts)
        if case == 'changed' and route == 'known':
            assert all(row['issue'] for row in replies['old']['rows'][-2:])
            truth = truth[:-3]
    assert actual == truth


def test_no_model_comparison():
    text = SOURCE + '\n' + SCREEN
    allowed = [(0, len(text))]
    start = perf_counter()
    rows = script_structure(text, allowed=allowed)
    baseline = map_script(rows)
    stamp = perf_counter()
    split = declared_rows(text, dict(RULE, start=0, end=len(SOURCE)), allowed=allowed)
    split += declared_rows(text, dict(CAPTION, start=len(SOURCE)+1, end=len(text)), allowed=allowed)
    candidate = map_script(split)
    print('V1 ms', (stamp-start)*1000, (perf_counter()-stamp)*1000)
    assert candidate == baseline
    report = check_verbatim(text, baseline, candidate)
    assert len(report.preserved) == 13 and not report.differences
    assert [item.reason for item in report.unverified] == ['document_excluded'] * 2
    assert len(set(row.span for row in candidate.body)) == 7
    for entry in report.preserved:
        item = entry.entry
        origin, = candidate.origins(item.target_id)
        assert candidate.destinations(origin) == (item,)
    short = check_verbatim(text, baseline, candidate.edit('19:duration', '4秒'))
    assert [(d.field, d.original) for d in short.differences] == [('duration', '4.5秒')]
    with pytest.raises(ValueError):
        declared_rows(text, dict(RULE, title='场头.*', start=0, end=len(SOURCE)), allowed=allowed)
