"""无大纲、无项目身份的章内事实仅作跨章候选。"""
import json
import os
from uuid import uuid4

from tests.chapter_save import save_chapter_sync
from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


def test_unlinked_chapters():
    _check_saved_sources(chapter_only=False)


def test_chapter_only_alias_remains_readable():
    _check_saved_sources(chapter_only=True)


def test_publish_alias_from_saved_chapter():
    _check_saved_sources(chapter_only=False, publish=True)


def _check_saved_sources(chapter_only, publish=False):
    replies = []
    with workload(iter(replies), mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        worker = launch()
        base = CHAPTER.rsplit('/', 1)[0]

        def read(url):
            return client.get(url).raise_for_status().json()['data']

        def prepare(url, action, target):
            line = f'林渡{action}{target}。'
            client.patch(url, json=dict(raw_text=line + '门外有暗号。', title='同题',
                                        expected_basis_version=read(url)['basis_version'])).raise_for_status()
            followup = {}

            def analyze(scope, **answer):
                replies.append((json.dumps(answer), 'stop'))
                accepted = client.post(url + '/analysis/tasks', json=dict(
                    request_id=str(uuid4()), scope=scope, basis_version=read(url)['basis_version'], **followup))
                task = execute(client, worker, accepted)
                assert task['status'] == 'succeeded', task
                followup.update(followup=dict(task_id=task['task_id'], intent='reanalyze_with_new_budget'))
                return task['result']

            analyze('classification', classifications=[dict(excerpt=s, category='剧情正文') for s in (line, '门外有暗号。')])
            roster = analyze('identity_reading', identities=[
                dict(unit=1, name=s, excerpt=s, reason='直接出现', attributes=dict(kind='person'))
                for s in ('林渡', target)])['identity_reading']['identities']
            people = {item['name']: item['id'] for item in roster}
            checked = dict(start=len(line), excerpt='门外有暗号。', reason='无新增')
            analyze('story_facts', no_additions=[checked], events=[dict(start=0, excerpt=line, action=action, nature='实际发生',
                    layer='现实', story_time='待定', audience='可见', participants=[
                        dict(start=0, excerpt='林渡', identity_id=people['林渡'], role='主体'),
                        dict(start=4, excerpt=target, identity_id=people[target], role='客体')])])
            client.patch(url, json=dict(condensed_text='另存', expected_basis_version=read(url)['basis_version'])).raise_for_status()
            return read(url + '/history')

        first = prepare(CHAPTER, '看向', '周宁')
        other = base + '/other'
        client.post(base, json=dict(id='other', project_id='project', index=2, title='同题', raw_text='')).raise_for_status()
        second = prepare(other, '望向', '阿旧')
        if chapter_only or publish:
            def post(url, **data):
                return client.post(url, json=data).raise_for_status().json()['data']

            def preview(**changes):
                return post(other + '/identity-preview', role_changes=dict(edits={}, **changes))

            person = post(PEOPLE, request_id=str(uuid4()), expected_revision=0,
                          attributes=dict(kind='person', display_name='旧先生'))
            before = read(PEOPLE)
            key = next(row['key'] for row in preview(selections=[])['evidence'] if row['name'] == '阿旧')
            changes = dict(project_matches={key: person['id']})
            confirmation = preview(**changes)['confirmation']
            save_chapter_sync(client, other, json=dict(role_changes=dict(edits={}, confirmation=confirmation,
                                                                        **changes))).raise_for_status()
            alias = next(row for row in read(other + '/project-differences') if row['value'] == '阿旧')
            if publish:
                assert alias['project_id'] == 'project' and alias['chapter_id'] == 'other'
                assert alias['target'] == person['id'] and alias['excerpt'] == '阿旧'
                request_id = str(uuid4())
                choice = dict(token=alias['token'], action='采用称谓', reason='核对第二章正式称谓',
                              expected_basis_version=read(other)['basis_version'])
                path = other + '/project-updates'
                receipt = post(path + '?project_id=project', request_id=request_id, groups=[choice])
                assert receipt['results'][0]['applied'], receipt
                assert read(path + '/' + request_id + '?project_id=project') == receipt
                updated, = read(PEOPLE)['items']
                assert updated['id'] == person['id'] and updated['attributes']['aliases'] == ['阿旧']
            else:
                post(other + '/suggestion-decisions?project_id=project', token=alias['token'],
                     action='仅保留本章', reason='此称呼仅用于本章')
            second = read(other + '/history')
        query = dict(name='林渡', project=True, chapter_indices=[1, 2])
        def continue_page(request):
            page = json.loads(request['messages'][-1]['content'])['results'][4]['project']
            more = dict(query, page_size=1, cursor=page.get('next_cursor', 'missing'))
            return lookup(more, dict(more, chapter_indices=[2]), dict(more, page_size=2))[0]

        replies.extend([lookup(query, dict(query, chapter_indices=[2], event=1),
                               dict(query, chapter_indices=[3]), dict(query, name='大门'),
                               dict(query, page_size=1), dict(query, full_text=True),
                               dict(query, event=1), dict(query, name='看向')),
                        (continue_page, 'tool_calls'),
                        (json.dumps(dict(identities=[dict(unit=1, name='林渡', excerpt='林渡', reason='直接出现',
                                                         attributes=dict(kind='person'))])), 'stop')])
        task = execute(client, worker, client.post(base + '/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='林渡看向大门。', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4()))))
        assert task['status'] == 'succeeded', task
        initial, feedback, continued = [r['request'] for r in receipts[-3:]]
        assert '阿旧' not in json.dumps(initial, ensure_ascii=False)
        assert '暗号' not in json.dumps(feedback, ensure_ascii=False)
        found, source, empty, missing, more, limited, invalid, by_action = json.loads(feedback['messages'][-1]['content'])['results']
        assert [(row['chapter_index'], row['event'], row['action']) for row in found['project']['items']] == [
            (1, 1, '看向'), (2, 1, '望向')]
        assert source['project']['source']['sources'] == [dict(start=0, excerpt='林渡望向阿旧。')]
        if chapter_only:
            assert read(PEOPLE) == before
            assert source['project']['source']['participants'][1]['name'] == '阿旧'
        assert empty['project']['status'] == '资料未建立'
        assert missing['project']['status'] == '范围内无匹配'
        assert more['project']['status'] == '仍有剩余'
        assert more['project']['items'] == found['project']['items'][:1]
        page, wrong, resized = json.loads(continued['messages'][-1]['content'])['results']
        assert page['project'] == dict(status='完整', items=found['project']['items'][1:])
        assert wrong['project'] == resized['project'] == dict(status='引用失效')
        assert limited['project'] == dict(status='读取受限', reason='超出正式出处的正文需另获授权')
        assert invalid['project'] == dict(status='查询失败')
        assert by_action['project']['items'] == found['project']['items'][:1]
        assert read(CHAPTER + '/history') == first and read(other + '/history') == second
