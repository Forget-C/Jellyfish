"""T01 通过已有身份、事实与公开任务检查一句概述的交付。"""
import json
from uuid import uuid4

import pytest

from .controlled import CHAPTER
from .test_fact_batches import facts_task
from .test_owner_correction import call, feedback


@pytest.mark.parametrize('request_cap', [None, 2])
def test_outline(request_cap):
    client = None

    def prepare(api, chapter):
        nonlocal client
        client = api
        client.patch('/api/v1/studio/chapters/chapter', json=dict(
            summary='旧摘要', expected_basis_version=chapter['basis_version'])).raise_for_status()

    def listed():
        return client.get('/api/v1/studio/chapters', params=dict(project_id='project')).raise_for_status().json()['data']['items']

    with facts_task('阿旧出场。灯亮。', prepare=prepare, request_cap=request_cap) as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('灯亮')],
                                     no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])), 'stop'))
        facts = analyze('story_facts')['result']
        assert facts['goal']['complete']
        assert facts['coverage']['body']['outcomes']['no_additions'] == [[0, 5]]
        assert facts['coverage']['body']['outcomes']['checked'] == [[5, 8]]
        assert facts['coverage']['complete']
        chapter = read()
        before = chapter['understanding']
        count = len(receipts)
        assert listed()[0]['summary'] == '旧摘要'
        assert read() == chapter

        partial = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='outline', basis_version=chapter['basis_version'],
            spans=[dict(start=5, end=7)]))
        assert partial.status_code == 422 and '全章' in partial.text, partial.text
        assert len(receipts) == count and read() == chapter
        assessment = dict(start=0, impact='无新增', reason='仅介绍人物')
        replies.append((json.dumps(dict(summary='灯亮了。', events=[1], assessments=[assessment])), 'stop'))
        task = analyze('outline')
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        assert task['status'] == 'succeeded', task.get('error')
        assert len(receipts) == count + 1
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert payload['identities'][0]['name'] == '阿旧'
        assert payload['events'] == before['events']
        outline = dict(summary='灯亮了。', events=before['events'])
        assert task['result']['outline'] == outline
        after = read()
        assert after['understanding'] == dict(before, outline=outline)
        assert after['summary'] == chapter['summary']
        assert listed()[0]['summary'] == '旧摘要'
        replies.extend([(call('search_source', query='灯亮'), 'tool_calls'),
                        (json.dumps(dict(summary='无效引用', events=[2])), 'stop')])
        failed = analyze('outline')
        assert failed['status'] == 'failed'
        assert feedback(receipts[-1]['request'], 'search_source')['matches']
        # 再次生成时只读取专项事实，前一版概述不能成为新证据。
        assert '灯亮了。' not in json.dumps(receipts[-2]['request']['messages'], ensure_ascii=False)
        assert read() == after
        for item in [dict(kind='未决线索', text='有疑问', relations=[1]),
                     dict(kind='剧情推进', text='缺少引用'),
                     dict(kind='工具截断', text='待继续', events=[1])]:
            replies.append((json.dumps(dict(summary='灯亮了。', events=[1], assessments=[assessment],
                                            items=[item])), 'stop'))
            assert analyze('outline')['status'] == 'failed'
            assert read() == after
        replies.append((json.dumps(dict(summary='未完', events=[1], assessments=[assessment])), 'length'))
        assert analyze('outline')['status'] == 'failed'
        assert read() == after

        def search(q):
            return client.get('/api/v1/studio/chapters', params=dict(project_id='project', q=q)).raise_for_status().json()['data']

        def save(**values):
            client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], **values)).raise_for_status()

        save()
        assert read()['summary'] == '灯亮了。'
        assert read()['summary_from_outline']
        assert search('旧摘要')['pagination']['total'] == 0
        assert search('亮了')['items'][0]['id'] == 'chapter'
        save(summary='绕过大纲')
        assert read()['summary'] == '灯亮了。'
        replies.append((json.dumps(dict(summary='屋里亮起来了。', events=[1], assessments=[assessment])), 'stop'))
        assert analyze('outline')['status'] == 'succeeded'
        assert read()['summary_from_outline']
        assert read()['summary'] == '灯亮了。'
        assert search('屋里')['pagination']['total'] == 0
        comparison = read()['understanding']['outline']
        assert comparison['summary'] == '灯亮了。'
        assert comparison['proposal']['summary'] == '屋里亮起来了。'
        save(outline_edit=dict(original=comparison, adopt=[0], summary='屋里亮起来了。', items=[]))
        assert search('屋里')['items'][0]['summary'] == '屋里亮起来了。'
        assert search('亮了')['pagination']['total'] == 0
        count = len(receipts)
        rows = read()['source_classifications']
        save(source_classifications=[dict(row, exclude=['剧情事实'], keep=[]) for row in rows])
        assert read()['understanding']['outline']['needs_review']
        assert read()['summary'] == ''
        assert search('屋里')['pagination']['total'] == 0
        save(raw_text="阿旧出场。灯灭。")
        stale = read()
        assert stale["understanding"]["outline"]["needs_review"]
        assert stale["summary"] == listed()[0]["summary"] == ""
        assert not stale["summary_from_outline"]
        save(summary="旧摘要")
        assert search("旧摘要")["pagination"]["total"] == 0
        assert search("屋里")["pagination"]["total"] == 0
        assert len(receipts) == count


@pytest.mark.parametrize('request_cap', [None, 2])
def test_draft_outline(request_cap):

    from tests.simplification_baseline import workload
    from .controlled import provider, task_cap
    from .test_admission import execute

    url = '/api/v1/studio/chapters'
    raw = '阿旧出场。'
    replies = [(json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')])), 'stop'),
               (json.dumps(dict(identities=[dict(unit=1, name='阿旧', excerpt='阿旧', reason='直接出现',
                                                  attributes=dict(kind='person'))])), 'stop')]
    with workload(iter(replies), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, _, launch):
        worker = launch()
        body = dict(project_id='project', raw_text=raw, draft_id=str(uuid4()))

        def analyze(scope):
            response = client.post(url + '/drafts/analysis/tasks', json=dict(body, scope=scope, request_id=str(uuid4())))
            task = execute(client, worker, response)
            assert task['status'] == 'succeeded', task.get('error')
            expected = 8 if scope == 'story_facts' else 3
            assert task['result']['budget']['task']['limits']['requests'] == (request_cap or expected)
            body.update(previous_task_id=task['task_id'], source_classifications=task['result']['classifications'],
                        followup=dict(task_id=task['task_id'], intent='reanalyze_with_new_budget'))
            return task['result']

        analyze('classification')
        reading = analyze('identity_reading')['identity_reading']
        person = reading['identities'][0]
        event = dict(start=0, excerpt=raw, action='出场', nature='实际发生', layer='现实', story_time='待定',
                     audience='可见', participants=[dict(start=0, excerpt='阿旧', identity_id=person['id'], role='主体')])
        replies.extend([(json.dumps(dict(events=[event])), 'stop'),
                        (json.dumps(dict(summary='阿旧登场。', events=[1])), 'stop')])
        facts = analyze('story_facts')
        result = analyze('outline')
        assert result["budget"]["task"]["used"]["requests"] == 1
        assert result['outline'] == dict(summary='阿旧登场。', events=facts['events'])
        replies.append((json.dumps(dict(events=[event])), 'stop'))
        resumed = analyze('story_facts')
        assert resumed['outline'] == result['outline']
        replies.append((json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')])), 'stop'))
        refreshed = analyze('classification')
        assert refreshed['outline'] == result['outline']
        assert refreshed['events'] == facts['events']
        assert result['identity_reading'] == reading
        assert result['events'] == facts['events']
        assert client.get(url + '/' + body['draft_id']).status_code == 404
        creation = dict(id=body['draft_id'], project_id='project', title='登场', index=27, raw_text=raw,
                        source_classifications=refreshed['classifications'],
                        draft_analysis=dict(task_id=body['previous_task_id'], draft_id=body['draft_id']),
                        outline_edit=dict(original=result['outline'], summary='阿旧初次出现。', items=[]))
        forged = dict(creation['outline_edit'], original=dict(result['outline'], events=[]))
        assert client.post(url, json=dict(creation, outline_edit=forged)).status_code == 409
        saved = client.post(url, json=creation)
        assert saved.status_code == 201, saved.text
        assert saved.json()["data"]["summary"] == "阿旧初次出现。"
        record, = client.get(url + '/' + body['draft_id'] + '/history').json()['data']
        assert record['understanding']['outline'] == dict(summary='阿旧初次出现。', events=facts['events'], manual=True)


def test_outline_cannot_skip_unresolved_turn():
    raw = '阿旧遇到林渡。他拿走手机。'
    people = [dict(unit=1, name=name, excerpt=name, reason='出现', attributes=dict(kind='person'))
              for name in ('阿旧', '林渡')]
    with facts_task(raw, people) as (read, analyze, event, _, replies, receipts):
        wait = dict(start=7, excerpt='他拿走手机', need='行动', anchor=dict(start=7, excerpt='他'))
        replies.append((json.dumps(dict(events=[event('阿旧遇到林渡')], waits=[wait])), 'stop'))
        analyze('story_facts')
        before = read()
        assert before['understanding']['fact_waits'], before
        replies.append((json.dumps(dict(summary='阿旧遇到林渡。', events=[1])), 'stop'))
        task = analyze('outline')
        assert task['status'] == 'failed', task
        assert '他拿走手机' in task['error']
        assert read() == before


def test_outline_needs_full_reading_even_with_manual_person_and_old_summary():

    client = None

    def prepare(api, chapter):
        nonlocal client
        client = api
        person = dict(id='jiu', name='阿旧', excerpt='阿旧', start=0, end=2,
                      mentioned_only=False, source='manual')
        api.patch(CHAPTER, json=dict(summary='旧摘要', source_identities=[person],
                                     expected_basis_version=chapter['basis_version'])).raise_for_status()

    with facts_task('阿旧出场。', [], prepare=prepare) as (read, _, _, _, _, receipts):
        before = read()
        tasks = client.get('/api/v1/film/tasks', params=dict(project_id='project')).json()['data']['items']
        response = client.post(CHAPTER + '/analysis/tasks', json=dict(
            request_id=str(uuid4()), scope='outline', basis_version=before['basis_version'],
            followup=dict(task_id=tasks[0]['task_id'], intent='reanalyze_with_new_budget')))
        assert response.status_code == 422 and '全文身份' in response.text, response.text
        assert len(receipts) == 1 and read() == before


def test_outline_excludes_disputed_cause_but_keeps_result():
    raw = '阿旧出场。电池过热且保护失效导致停机。'
    clients = []
    with facts_task(raw, prepare=lambda api, _: clients.append(api)) as (read, analyze, event, _, replies, receipts):
        cause = dict(start=5, excerpt=raw[5:-1], meaning='cause',
                     sources=[dict(start=5, excerpt='电池过热', action='电池过热')])
        rows = [event('阿旧出场'), event('电池过热'), event('保护失效'), dict(event('停机'), causes=[cause])]
        replies.append((json.dumps(dict(events=rows)), 'stop'))
        facts = analyze('story_facts')['result']['events']
        assert facts[-1]['causes'][0]['meaning'] == 'cause'
        replies.append((json.dumps(dict(summary='发生停机。', events=[4])), 'stop'))
        task = analyze('outline')
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert not payload['events'][-1].get('causes')
        assert task['result']['outline']['events'][0]['action'] == '停机'
        assert read()['understanding']['events'] == facts
        api, = clients
        api.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], title='故障')).raise_for_status()
        assert read()['summary'] == '发生停机。'
        listed = api.get('/api/v1/studio/chapters', params=dict(project_id='project', q='发生停机'))
        assert listed.json()['data']['items'][0]['summary'] == '发生停机。'


def test_outline_preserves_negation_and_memory():
    raw = '阿旧没有离开。回忆中天亮。现在下雨。'
    with facts_task(raw) as (read, analyze, event, _, replies, receipts):
        rows = [dict(event('阿旧没有离开'), action='离开', nature='否定'),
                dict(event('回忆中天亮'), action='天亮', layer='回忆'), event('现在下雨')]
        replies.append((json.dumps(dict(events=rows)), 'stop'))
        facts = analyze('story_facts')['result']['events']
        assert len(facts) == 3
        views = [dict(event=1, field='nature', value='否定', when='待定', wording='没有走'),
                 dict(event=2, field='layer', value='回忆', when='待定', wording='记忆中的天亮')]
        draft = dict(summary='阿旧没有走。记忆中的天亮与眼前的雨相对。', events=[1, 2, 3], views=views)
        replies.append((json.dumps(draft), 'stop'))
        task = analyze('outline')
        assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['events'] == facts
        assert task['result']['outline']['events'] == facts
        replies.append((json.dumps(dict(summary='阿旧走了。天亮了。', events=[1, 2])), 'stop'))
        assert analyze('outline')['status'] == 'failed'
        assert read()['understanding']['outline'] == task['result']['outline']


def test_outline_request():
    with facts_task('阿旧进门。灯灭。') as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('阿旧进门'), event('灯灭')])), 'stop'))
        analyze('story_facts')
        before = read()['understanding']
        variants = {'突出人物，不要忘记改写剧本': '阿旧进门时灯灭了。',
                    '突出转折': '灯灭了，此时阿旧进门。', '': '阿旧进门，灯灭。'}

        def respond(request):
            sent = next(m for m in request['messages'] if m['role'] == 'user')
            focus = json.loads(sent['content'])['suggestion']
            return json.dumps(dict(summary=variants[focus], events=[1, 2]))

        for suggestion, summary in variants.items():
            count = len(receipts)
            replies.extend([(call('search_source', query='阿旧'), 'tool_calls'),
                            (respond, 'stop')])
            task = analyze('outline', suggestion=suggestion)
            assert task['status'] == 'succeeded', task
            assert len(receipts) == count + 2
            request = receipts[count]['request']
            payload = json.loads(request['messages'][-1]['content'])
            assert payload['suggestion'] == suggestion
            assert payload['events'] == before['events']
            assert 'raw_text' not in payload and 'outline' not in payload
            assert [tool['function']['name'] for tool in request['tools']] == ['search_source']
            result = feedback(receipts[-1]['request'], 'search_source')
            assert result['explanations'][0]['text'] == '阿旧是人名'
            current = task['result']['outline']
            assert current.get('proposal', current)['summary'] == summary
            assert current['summary'] == next(iter(variants.values()))
            assert read()['understanding'] == dict(before, outline=task['result']['outline'])


def test_outline_uses_reference_and_contrast():
    raw = '林渡和阿旧分别推门。'
    people = [dict(unit=1, name=name, excerpt=name, reason='出现', attributes=dict(kind='person'))
              for name in ('林渡', '阿旧')]
    contrast = dict(left=1, right=2, unit=1, excerpt=raw, reason='分别推门', basis='同时独立行动')
    with facts_task(raw, people, comparisons=[contrast]) as (read, analyze, event, _, replies, receipts):
        first = read()['understanding']['identity_reading']['identities'][0]['id']
        ref = dict(excerpt='林渡', occurrence=1, role='主体', targets=[first],
                   certainty='已确定', reason='名字', evidence=[raw])
        replies.append((json.dumps(dict(references=[ref])), 'stop'))
        assert analyze('references')['status'] == 'succeeded'
        replies.append((json.dumps(dict(events=[event(raw[:-1])])), 'stop'))
        analyze('story_facts')
        before = read()['understanding']
        assert before['references'] and before['identity_reading']['comparisons']
        replies.append((json.dumps(dict(summary=raw, events=[1])), 'stop'))
        assert analyze('outline')['status'] == 'succeeded'
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert payload['references'] == before['references']
        assert payload['counterevidence'] == before['identity_reading']['comparisons']


def test_outline_preserves_feature_context():
    raw = '阿旧戴着红帽。'
    with facts_task(raw) as (read, analyze, event, _, replies, receipts):
        feature = dict(anchor='提及', quote='阿旧', kind='颜色', detail='红帽', purpose='辨认',
                       duration='阶段性', story_time='现在', layer='现实')
        replies.append((json.dumps(dict(classifications=[
            dict(excerpt=raw, category='剧情正文', features=[feature])])), 'stop'))
        assert analyze('full')['status'] == 'succeeded'
        replies.append((json.dumps(dict(events=[event('阿旧戴着红帽')])), 'stop'))
        assert analyze('story_facts')['status'] == 'succeeded'
        before = read()['understanding']
        assert before['features']
        replies.append((json.dumps(dict(summary=raw, events=[1])), 'stop'))
        assert analyze('outline')['status'] == 'succeeded'
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert payload['features'] == before['features']


@pytest.mark.parametrize("linked", [False, True])
def test_outline_update(linked):
    """删去一条线索所引的唯一句子，其他人工文字仍按原稿保留。"""
    client = None

    def prepare(api, _):
        nonlocal client
        client = api

    raw = '阿旧出场。灯亮。门开。'
    with facts_task(raw, prepare=prepare) as (read, analyze, event, _, replies, receipts):
        replies.append((json.dumps(dict(events=[event('灯亮'), event('门开')],
                                        no_additions=[dict(start=0, excerpt='阿旧出场。', reason='无新增')])), 'stop'))
        assert analyze('story_facts')['status'] == 'succeeded'
        assessment = dict(start=0, impact='无新增', reason='仅介绍人物')
        items = [dict(kind='未决线索', text='谁开灯？', events=[1]), dict(kind='未决线索', text='谁开门？', events=[2])]
        replies.append((json.dumps(dict(summary='灯亮了。', events=[2 if linked else 1], items=items, assessments=[assessment])), 'stop'))
        original = analyze('outline')['result']['outline']
        edit = dict(original=original, summary='灯光乍现。', items=['开灯的人呢？', '门外是谁？'])
        client.patch(CHAPTER, json=dict(outline_edit=edit, expected_basis_version=read()["basis_version"])).raise_for_status()
        changed = raw.replace('门开。', '')
        client.patch(CHAPTER, json=dict(raw_text=changed, expected_basis_version=read()["basis_version"])).raise_for_status()
        outline = read()['understanding']['outline']
        assert outline['items'][1]['needs_review']
        assert not outline['items'][0].get('needs_review')
        replies.append((json.dumps(dict(classifications=[dict(excerpt=changed, category='剧情正文')])), 'stop'))
        assert analyze('classification')['status'] == 'succeeded'
        before = read()
        for invalid in ['', json.dumps(dict(items=[], assessments=[assessment]))]:
            replies.append((invalid, 'stop'))
            assert analyze('outline')['status'] == 'failed'
            assert read() == before
        overview = dict(summary='灯光亮起。', events=[1]) if linked else {}
        replies.append((json.dumps(dict(**overview, items=[dict(kind='未决线索', text='谁点的灯？', events=[1])],
                                       assessments=[assessment])), 'stop'))
        task = analyze('outline')
        assert task['status'] == 'succeeded', task
        payload = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert payload['update'] == dict(summary=linked, items=[dict(position=2, kind='未决线索')])
        updated = read()['understanding']['outline']
        assert updated['summary'] == edit['summary']
        assert [item['text'] for item in updated['items']] == edit['items']
        assert updated['items'][1]['proposal']['text'] == '谁点的灯？'
        choice = dict(original=updated, summary=updated['summary'], items=[edit['items'][0], '是谁让灯亮了？'])
        for positions in [[0], [1], [2, 2], [-1], [3]]:
            assert client.patch(CHAPTER, json=dict(outline_edit=dict(choice, adopt=positions),
                                expected_basis_version=read()['basis_version'])).status_code == 422
        if linked:
            assert client.patch(CHAPTER, json=dict(outline_edit=dict(choice, adopt=[2]),
                                expected_basis_version=read()['basis_version'])).status_code == 422
            choice['summary'] = overview['summary']
        client.patch(CHAPTER, json=dict(outline_edit=dict(choice, adopt=[0, 2] if linked else [2]),
                     expected_basis_version=read()['basis_version'])).raise_for_status()
        saved = read()['understanding']['outline']
        assert saved['summary'] == choice['summary']
        assert saved['items'][0] == updated['items'][0]
        assert saved['items'][1] == dict(updated['items'][1]['proposal'], text='是谁让灯亮了？', manual=True)


def test_outline_employment_end():
    """独立事件改换所指只影响相关线索，删除任职结束依据不能延长任期。"""
    client = None

    def prepare(api, _):
        nonlocal client
        client = api

    start = '林渡2024年1月1日任铜表厂厂长。'
    end = '2024年2月1日离职。'
    raw = start + end + '林渡关灯。'
    people = [dict(unit=1, name=name, excerpt=raw[raw.index(name):raw.index(name)+4], reason='直接出现', attributes=dict(kind=kind),
                   aliases=[dict(unit=1, excerpt=name, occurrence=i+1) for i in range(raw.count(name))])
              for name, kind in [('林渡', 'person'), ('铜表厂', 'group')]]
    with facts_task(raw, identities=people, prepare=prepare, passages=[start + end, '林渡关灯。']) as (
            read, analyze, event, _, replies, receipts):
        ids = {row['name']: row['id'] for row in read()['understanding']['identity_reading']['identities']}
        claim = dict(code='employed', scope='现实', source=ids['林渡'], target=ids['铜表厂'], start=0, excerpt=start,
                     qualifiers=dict(position='厂长'), joint_sources=[dict(start=len(start), excerpt=end)],
                     period=dict(change='started', when='2024年1月1日', until='2024年2月1日'))
        replies.append((json.dumps(dict(events=[event('林渡关灯')], relations=[claim])), 'stop'))
        facts = analyze('story_facts')
        assert facts['status'] == 'succeeded', facts['error']
        items = [dict(kind='未决线索', text='林渡为何关灯？', events=[1])]
        replies.append((json.dumps(dict(summary='林渡曾任铜表厂厂长。', relations=[1], items=items)), 'stop'))
        result = analyze('outline')
        assert result['status'] == 'succeeded', result
        count = len(receipts)

        def save(text):
            client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], raw_text=text)).raise_for_status()
            return read()

        save(raw)
        original = read()['understanding']['outline']
        edit = dict(original=original, summary=original['summary'], items=['有人关灯。'])
        client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], raw_text='\n' + raw,
                                        outline_edit=edit)).raise_for_status()
        moved = read()
        assert moved['understanding']['outline']['items'][0]['manual']
        assert moved['understanding']['outline']['relations'][0]['start'] == 1
        changed = save(raw.replace('林渡关灯', '阿旧关灯'))
        assert changed['summary'] == '林渡曾任铜表厂厂长。', str(changed['understanding']['relations'])
        assert changed['understanding']['outline']['items'][0]['needs_review']
        stale = save(changed['raw_text'].replace(end, ''))
        assert stale['summary'] == ''
        outline = stale['understanding']['outline']
        assert outline['needs_review']
        assert outline['relations'][0]['until_date'] == '2024-02-01'
        assert len(receipts) == count


def test_manual_outline_reorder_and_merge():
    clients = []
    with facts_task('阿旧出场。灯亮。门开。', prepare=lambda api, _: clients.append(api)) as (
            read, analyze, event, _, replies, _):
        api, = clients
        replies.append((json.dumps(dict(events=[event('阿旧出场'), event('灯亮'), event('门开')])), 'stop'))
        analyze('story_facts')

        def generate(items):
            replies.append((json.dumps(dict(summary='阿旧登场。', events=[1], items=items)), 'stop'))
            task = analyze('outline')
            assert task['status'] == 'succeeded', task.get('error')
            return read()['understanding']['outline']

        def save(original, items, adopt):
            edit = dict(original=original, summary='阿旧到场。', items=items, adopt=adopt)
            api.patch(CHAPTER, json=dict(outline_edit=edit, expected_basis_version=read()['basis_version'])).raise_for_status()

        lamp = dict(kind='未决线索', text='谁开灯？', events=[2])
        door = dict(kind='未决线索', text='谁开门？', events=[3])
        save(generate([lamp, door]), [lamp['text'], door['text']], [])
        updated = generate([dict(door, text='门外是谁？'), dict(lamp, text='灯是谁开的？')])
        assert updated['summary'] == '阿旧到场。'
        assert [item['proposal']['text'] for item in updated['items']] == ['灯是谁开的？', '门外是谁？']
        merged = generate([dict(lamp, text='谁开了灯和门？', events=[2, 3])])
        assert len(merged['items']) == 2
        assert merged['proposal']['items'][0]['text'] == '谁开了灯和门？'
        save(merged, ['谁点灯开门？'], [0])
        item, = read()['understanding']['outline']['items']
        assert item['manual'] and item['text'] == '谁点灯开门？'
        assert [row['action'] for row in item['events']] == ['灯亮', '门开']
