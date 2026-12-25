"""T01、T19 经正式保存后，另一章只读查证持有与独立权属。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload
from .controlled import CHAPTER
from .handover import inputs
from .test_admission import execute
from .test_fact_handover import identities, original, variant
from .test_story_ten import scenario
from .test_identity_clues import PEOPLE, lookup
from .test_mysql_budget import measured


def test_saved_items():
    replies = []
    with workload(iter(replies), worker_env={'JELLYFISH_SOURCE_AGENT': '1'}, mysql=bool(os.getenv(TARGET_ENV)),
                  provider_handler=measured) as (client, _, receipts, launch):
        worker = launch()
        base = CHAPTER.rsplit('/', 1)[0]

        def read(url):
            return client.get(url).raise_for_status().json()['data']

        def prepare(index, case):
            url = CHAPTER if index == 1 else base + '/' + str(index)
            raw = inputs().raw_text
            if index != 1:
                client.post(base, json=dict(id=str(index), project_id='project', index=index,
                                            title=case, raw_text='')).raise_for_status()
                raw = ''.join(row['excerpt'] for row in scenario(case)['classifications'])
                if case == '受托':
                    raw = '工程师在车间外。工程师委托林渡收好眼镜，阿旧在场。'
            followup = {}

            def analyze(scope, *answers):
                replies.extend((json.dumps(answer), 'stop') for answer in answers)
                task = execute(client, worker, client.post(url + '/analysis/tasks', json=dict(
                    request_id=str(uuid4()), scope=scope, basis_version=read(url)['basis_version'], **followup)))
                assert task['status'] == 'succeeded', task.get('error')
                followup.update(followup=dict(task_id=task['task_id'], intent='reanalyze_with_new_budget'))
                return task['result']

            def event(word):
                return dict(start=raw.index(word), excerpt=word, action=word, nature='实际发生',
                            layer='现实', story_time='待定', audience='可见', participants=[])

            client.patch(url, json=dict(raw_text=raw, expected_basis_version=read(url)['basis_version'])).raise_for_status()
            analyze('classification', dict(classifications=[dict(excerpt=raw, category='剧情正文')]))
            roster = analyze('identity_reading', dict(identities=identities(raw)))['identity_reading']['identities']
            ids = {item['name']: item['id'] for item in roster}
            if index == 1:
                result = analyze('story_facts', *original(event, ids, True))
                assert result['stages'][0]['withdrawn_ownership'][0]['source'] == ids['林渡']
            else:
                body = variant(case, raw, event, ids)
                if case == '受托':
                    body['events'][0]['participants'].append(dict(
                        start=8, excerpt='工程师', role='委托者', identity_id=ids['工程师']))
                    analyze('story_facts', body)
                else:
                    claim, = body['relations']
                    analyze('story_facts', body, dict(findings=[
                        dict(claim=claim, kind='客观归属', reason=claim['excerpt'], counter=[])]))
            client.patch(url, json=dict(condensed_text='另存', expected_basis_version=read(url)['basis_version'])).raise_for_status()
            return ids

        graph = read(PEOPLE)
        ids = prepare(1, '错误权属')
        custody = prepare(2, '受托')
        prepare(3, '未接住')
        history = read(CHAPTER + '/history')
        query = dict(name='眼镜', project=True, chapter_indices=[1], item_evidence=True)
        answer = dict(unit=1, name='眼镜', excerpt='眼镜', reason='追踪物件', attributes=dict(kind='object'))
        replies.extend([lookup(query, dict(query, chapter_indices=[2]), dict(query, chapter_indices=[3]),
                               dict(query, event=1), dict(query, page_size=1)),
                        (json.dumps(dict(identities=[answer])), 'stop')])
        task = execute(client, worker, client.post(base + '/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='眼镜归谁？', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4()))))
        assert task['status'] == 'succeeded', task
        initial, feedback = [r['request'] for r in receipts[-2:]]
        assert '工程师' not in json.dumps(initial, ensure_ascii=False)
        found, kept, failed, invalid, more = json.loads(feedback['messages'][-1]['content'])['results']
        transfer, owner = found['project']['items']
        assert invalid['project'] == {'status': '查询失败'}
        assert more['project']['status'] == '仍有剩余' and more['project']['items'] == [transfer]
        assert more['project']['next_cursor']
        assert transfer['transfer'] == dict(ended=ids['林渡'], started=ids['阿旧'], item=ids['眼镜'])
        assert owner['code'] == 'owns' and owner['source'] == ids['工程师'] and owner['name'] == '工程师'
        assert owner['excerpt'] == '林渡把工程师的眼镜递给阿旧。' and owner['start'] == 8
        entrust, keeper = kept['project']['items']
        assert [(p['name'], p['role']) for p in entrust['source']['participants']] == [
            ('林渡', '保管者'), ('眼镜', '保管物'), ('工程师', '委托者')]
        assert keeper['code'] == 'keeps' and keeper['source'] == custody['林渡']
        assert 'owns' not in json.dumps(kept)
        attempt, _ = failed['project']['items']
        assert attempt['outcome']['excerpt'] == '未接住'
        assert 'transfer' not in attempt
        assert read(CHAPTER + '/history') == history and read(PEOPLE) == graph
