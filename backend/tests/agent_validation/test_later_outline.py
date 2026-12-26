"""匿名者的后章大纲只指路，原句和项目候选分别查证。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import stop, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


def test_later_outline():
    replies = []
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        worker = launch()
        base = CHAPTER.rsplit('/', 1)[0]
        later = base + '/later'

        def read(url):
            return client.get(url).raise_for_status().json()['data']

        def save(url, **body):
            client.patch(url, json=dict(expected_basis_version=read(url)['basis_version'], **body)).raise_for_status()

        for name, job in [('林渡', '工程师'), ('林宁', '医生')]:
            client.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                attributes=dict(display_name=name, kind='person', aliases=['林先生'],
                                identification=job))).raise_for_status()
        save(CHAPTER, raw_text='巡线人来了，有人叫他林先生。')
        line = '工程师林渡就是巡线人。'
        client.post(base, json=dict(id='later', project_id='project', index=2, title='后来',
                                    summary='巡线人旧摘要。', raw_text=line + '门外有暗号。')).raise_for_status()
        followup = {}

        def analyze(scope, **answer):
            replies.append((json.dumps(answer), 'stop'))
            task = execute(client, worker, client.post(later + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=read(later)['basis_version'], **followup)))
            assert task['status'] == 'succeeded', task['error']
            followup.update(followup=dict(task_id=task['task_id'], intent='reanalyze_with_new_budget'))
            return task['result']

        analyze('classification', classifications=[dict(excerpt=s, category='剧情正文') for s in (line, '门外有暗号。')])
        person, = analyze('identity_reading', identities=[
            dict(unit=1, name='林渡', excerpt='林渡', reason='直接出现',
                 attributes=dict(kind='person'))])['identity_reading']['identities']
        analyze('story_facts', events=[dict(start=0, excerpt=line, action='就是', nature='实际发生',
                layer='现实', story_time='待定', audience='可见', participants=[
                    dict(start=3, excerpt='林渡', identity_id=person['id'], role='主体')])])
        summary = '巡线人的身份揭晓。'
        analyze('outline', summary=summary, events=[1], assessments=[dict(start=len(line), impact='次要', reason='暗号无关')])
        save(later, condensed_text='另存')
        history = read(CHAPTER + '/history')
        before = [read(url) for url in (CHAPTER, later, PEOPLE)]
        query = dict(name='巡线人', project=True, chapter_indices=[2])
        alias = dict(name='林先生', project=True)
        outline = dict(query, outline=True)

        def expand(request):
            hit, named, invalid, miss = json.loads(request['messages'][-1]['content'])['results']
            assert invalid['project']['status'] == '查询失败'
            assert miss['project']['status'] == '范围内无匹配'
            entry, = hit['project']['items']
            return lookup(dict(query, event=entry['events'][0]),
                          *(dict(alias, candidate_id=row['id']) for row in named['project']['items']))[0]

        reason = '后章工程师林渡符合，林宁是医生，前章仍未确认'
        replies.extend([lookup(outline, alias, dict(outline, event=1), dict(outline, name='林先生')),
                        (expand, 'tool_calls'), (json.dumps(dict(
            identities=[dict(unit=1, name='巡线人', excerpt='巡线人', reason='直接出现', attributes=dict(kind='person'))],
            questions=[dict(unit=1, excerpt='林先生', reason=reason)])), 'stop')])
        task = execute(client, worker, client.post(CHAPTER + '/analysis/tasks', json=dict(
            basis_version=read(CHAPTER)['basis_version'], scope='identity_reading', request_id=str(uuid4()))))
        assert task['status'] == 'succeeded', task['error']
        initial, first, detail = [r['request'] for r in receipts[-3:]]
        assert '林渡' not in json.dumps(initial, ensure_ascii=False)
        assert line not in json.dumps(first, ensure_ascii=False)
        assert '暗号' not in json.dumps(detail, ensure_ascii=False)
        hit = json.loads(first['messages'][-1]['content'])['results'][0]['project']['items'][0]
        assert hit['summary'] == summary and hit['events'] == [1]
        direct, *people = json.loads(detail['messages'][-1]['content'])['results']
        assert direct['project']['source']['sources'] == [dict(start=0, excerpt=line)]
        assert direct['project']['revision'] == hit['revision']
        assert {fact['value'] for row in people for fact in row['project']['items'][0]['facts']
                if fact['field'] == 'identification'} == {'工程师', '医生'}
        assert task['result']['identity_reading']['questions'][0]['reason'] == reason
        assert read(CHAPTER + '/history') == history
        early = read(CHAPTER)
        assert early['raw_text'] == before[0]['raw_text']
        assert not early['understanding'].get('events')
        assert [read(later), read(PEOPLE)] == before[1:]
        assert '巡线人旧摘要' not in json.dumps(detail, ensure_ascii=False)

        stop(worker)
        restricted = launch(interrupt='withdraw-later')
        replies.extend([lookup(outline, dict(query, event=hit['events'][0]),
                               dict(name='巡线人', project=True, summary_index=2, summary_line=1), alias),
                        (json.dumps(dict(identities=[], questions=[
                            dict(unit=1, excerpt='林先生', reason='称谓重名，后章待核对')])), 'stop')])
        result = execute(client, restricted, client.post(base + '/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text=early['raw_text'], draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4()))))
        assert result['status'] == 'succeeded', result['error']
        feedback = receipts[-1]['request']
        denied, old, legacy, available = json.loads(feedback['messages'][-1]['content'])['results']
        assert all(row['project'] == dict(status='读取受限') for row in (denied, old, legacy))
        assert {r['name'] for r in available['project']['items']} == {'林渡', '林宁'}
        assert all(value not in json.dumps(feedback, ensure_ascii=False) for value in (line, summary, '巡线人旧摘要'))
        assert result['result']['identity_reading']['questions'][0]['reason'] == '称谓重名，后章待核对'
