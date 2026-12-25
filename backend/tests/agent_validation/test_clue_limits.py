"""Observe actual chapter tool responses at the controlled provider."""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


def test_outline_tool_bytes():
    query = dict(name='医生', project=True)
    answer = json.dumps(dict(identities=[dict(name='医生', unit=1, excerpt='医生', reason='直接出现',
                                             attributes=dict(kind='person'))]))
    questions = [dict(query, summary_index=i) for i in range(2, 5)]
    replies = [lookup(*questions), lookup(questions[2]), (answer, 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        base = CHAPTER.rsplit('/', 1)[0]
        notes = ['医生' + '甲' * size + '完整尾句。' for size in (8192, 7900, 4000)]
        for i, note in enumerate(notes, 2):
            client.post(base, json=dict(id=f'later{i}', project_id='project', index=i, title='后来',
                                        summary=note, raw_text='医生。')).raise_for_status()
        accepted = client.post(base + '/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='医生进门。', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4())))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        first, second = [r['request']['messages'][-1]['content'] for r in receipts[1:]]
        print('tool bytes', len(first.encode()), len(second.encode()))
        assert len(first.encode()) <= 32 * 1024
        huge, known, retry = [row['project'] for row in json.loads(first)['results']]
        assert huge['status'] == retry['status'] == '触限'
        assert known['summary'] == notes[1]
        assert json.loads(second)['results'][0]['project']['summary'] == notes[2]


def test_neighboring_packet_sizes():
    """Calibrate the variable text against the actual wire envelope, not an estimated token count."""
    replies = []
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        base = CHAPTER.rsplit('/', 1)[0]
        worker = launch()

        def run(name, *batches):
            replies.extend(lookup(*batch) for batch in batches)
            answer = dict(name=name, unit=1, excerpt=name, reason='直接出现', attributes=dict(kind='person'))
            replies.append((json.dumps(dict(identities=[answer])), 'stop'))
            start = len(receipts)
            accepted = client.post(base + '/drafts/analysis/tasks', json=dict(
                project_id='project', raw_text=name + '进门。', draft_id=str(uuid4()),
                scope='identity_reading', request_id=str(uuid4())))
            task = execute(client, worker, accepted)
            assert task['status'] == 'succeeded', task.get('error')
            return [item['request']['messages'][-1]['content'] for item in receipts[start + 1:]]

        def facts(text, padding):
            width, extra = divmod(padding, 8)
            values = []
            for i in range(8):
                han, latin = divmod(width + (i < extra), 3)
                values.append(text + str(i) + '字' * han + 'x' * latin)
            return values

        def probe(index, name, padding=(0, 0, 0, 0)):
            hit, detail, note, last = padding
            values = facts(name, hit) + facts('路人', detail)
            person = client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind='person', experiences=values))).raise_for_status().json()['data']
            query = dict(name=name, project=True, keyword=True)
            expanded = dict(query, candidate_id=person['id'])
            outline = dict(name=name, project=True, summary_index=index)
            other = dict(outline, summary_index=index + 1)
            pair = '\n'.join(name + 'x' * size + '。' for size in (last // 2, last - last // 2))
            for n, text in [(index, name + 'x' * note + '。'), (index + 1, pair)]:
                client.post(base, json=dict(id=f'later{n}', project_id='project', index=n, title='后来',
                    summary=text, raw_text='原句。')).raise_for_status()
            return run(name, [query], [expanded]) + run(name, [outline], [other, dict(other, summary_line=2)])

        wires = probe(2, '医师')
        sizes = [len(wire.encode()) for wire in wires]
        print('wire overheads', sizes, flush=True)
        candidate, details, summary, packet = [1024 * k - n for k, n in zip((8, 16, 24, 32), sizes)]
        for step, name in enumerate(('甲师', '乙师', '丙师'), -1):
            wires = probe(6 + step * 2, name, (candidate + step, details - candidate, summary + step, packet + step))
            print('bytes', step, [len(wire.encode()) for wire in wires], flush=True)
            for k, wire in zip((8, 16, 24, 32), wires):
                row = json.loads(wire)['results'][-1]
                if step <= 0:
                    assert len(wire.encode()) == k * 1024 + step
                    assert row['project']['status'] == '完整'
                else:
                    assert row['project'] == dict(status='触限', reason='bytes')
                    assert 'delivery' not in row and 'refs' not in row

        scopes = [dict(name='医生', project=True, chapter_indices=list(range(2, n + 2)), outline=True)
                  for n in (4, 5, 6)]
        accepted, rejected = run('医生', scopes[:2], scopes[2:])
        assert [row['project']['status'] for row in json.loads(accepted)['results']] == ['资料未建立'] * 2
        assert json.loads(rejected) == dict(status='查询失败')


def test_candidate_condition_pages():
    """An oversized list can be read one complete alias condition at a time."""
    query = dict(name='林先生', project=True)
    single = dict(query, page_size=1)

    def resume(request):
        limited, first = [row['project'] for row in json.loads(request['messages'][-1]['content'])['results']]
        assert limited == dict(status='触限', reason='bytes')
        assert first['status'] == '仍有剩余'
        return lookup(dict(single, cursor=first['next_cursor']), dict(query, page_size=6))[0]

    row = dict(name='林先生', unit=1, excerpt='林先生', reason='直接出现', attributes=dict(kind='person'))
    replies = [lookup(query, single), (resume, 'tool_calls'), (json.dumps(dict(identities=[row])), 'stop')]
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        notes = [f'第{i}次' + '甲' * 244 + '完整尾句' for i in range(2)]
        for i, note in enumerate(notes):
            client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=f'林{i}', kind='person', aliases=['林先生']),
                alias_conditions=[dict(speaker=note, occasion=note, place=note, stage=note, note=note)]
            )).raise_for_status()
        accepted = client.post(CHAPTER.rsplit('/', 1)[0] + '/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='林先生进门。', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4())))
        task = execute(client, launch(), accepted)
        assert task['status'] == 'succeeded', task.get('error')
        first, second = [r['request']['messages'][-1]['content'] for r in receipts[1:]]
        assert [row['project']['status'] for row in json.loads(second)['results']] == ['完整', '查询失败']
        for note in notes:
            assert (note in first) != (note in second)
