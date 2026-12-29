"""独立验收实际查证回传和项目变更。"""
import json
from uuid import uuid4

import pytest

from tests.agent_validation.controlled import CHAPTER, provider
from tests.agent_validation.test_admission import execute
from tests.agent_validation.test_identity_clues import PEOPLE, lookup
from tests.chapter_save import save_chapter_sync
from tests.chapter_scope_tracing import received
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, workload


def test_cross_chapter(receiver):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    query = dict(project=True, name='林先生')
    summary = '林先生住在海边。'
    calls, reason = lookup(dict(query, summary_index=2), query, query,
                           dict(query, chapter_indices=[2], full_text=True))
    calls[0]['id'] = 'call_25'
    row = dict(name='林先生', unit=1, excerpt='林先生', attributes=dict(kind='person'), reason='直接出现')
    replies = [(calls, reason), (json.dumps(dict(identities=[row])), 'stop')]
    with workload(iter(replies), endpoint, endpoint, provider_handler=provider) as (api, _, receipts, launch):
        base = CHAPTER.rsplit('/', 1)[0]
        api.post(base, json=dict(id='later', project_id='project', index=2, title='后来',
                                 summary=summary, raw_text='未授权原文。')).raise_for_status()
        api.post(PEOPLE, json=dict(request_id=str(uuid4()), expected_revision=0,
                 attributes=dict(display_name='林渡', kind='person', aliases=['林先生']))).raise_for_status()
        task = execute(api, launch(), api.post(base + '/drafts/analysis/tasks', json=dict(
            project_id='project', raw_text='林先生来了。', draft_id=str(uuid4()),
            scope='identity_reading', request_id=str(uuid4()))))
        assert task['status'] == 'succeeded', task['error']
        assert len(receipts) == 2
        first, second = receipts[0], receipts[1]
        assert '林渡' not in json.dumps(first, ensure_ascii=False)
        assert '未授权原文' not in json.dumps(second, ensure_ascii=False)
        answer = second['request']['messages'][-1]
        assert answer['tool_call_id'] == 'call_25'
        chapter, person, reuse, denied = [r['project'] for r in json.loads(answer['content'])['results']]
        assert chapter['summary'] == summary
        assert person['items'][0]['name'] == '林渡'
        assert reuse['status'] == '已提供' and denied['status'] == '读取受限'
    rows = [attributes([s], s.name) for s in received(batches)]
    tool, = [r for r in rows if r.get('tool.call.id') == 'call_25']
    assert tool['tool.name'] == 'identity_clues'
    assert tool['project.lookup'] == '1:chapter:完整,2:project:完整,3:project:已提供,4:chapter:读取受限'
    assert '未授权原文' not in str(rows)


@pytest.mark.parametrize('publish', [False, True])
def test_project_decision(receiver, publish):
    assert not (BACKEND / '.env').exists()
    endpoint, batches = receiver
    with workload(iter([]), endpoint, endpoint, provider_handler=provider) as (api, _, receipts, _):
        def read(url):
            return api.get(url).raise_for_status().json()['data']

        def post(url, **data):
            return api.post(url, json=data).raise_for_status().json()['data']

        alias = '阿旧'
        person = post(PEOPLE, request_id=str(uuid4()), expected_revision=0,
                      attributes=dict(kind='person', display_name='旧先生'))
        before = read(PEOPLE)
        local = dict(id='1', name=alias, start=0, end=2, excerpt=alias, source='manual', mentioned_only=False)
        save_chapter_sync(api, CHAPTER, json=dict(raw_text='阿旧来了。', source_identities=[local])).raise_for_status()
        preview = CHAPTER + '/identity-preview'
        entry, = post(preview, role_changes=dict(edits={}, selections=[]))['evidence']
        changes = dict(edits={}, project_matches={entry['key']: person['id']})
        confirmation = post(preview, role_changes=changes)['confirmation']
        save_chapter_sync(api, CHAPTER, json=dict(role_changes=dict(changes, confirmation=confirmation))).raise_for_status()
        differences = CHAPTER + '/project-differences'
        item, = [row for row in read(differences) if row['value'] == alias]
        assert not item['decision'] and read(PEOPLE) == before
        chapter = read(CHAPTER)
        preview_rows = post(CHAPTER + '/draft-differences', expected_basis_version=chapter['basis_version'],
                            condensed_text='试算')
        assert any(r['value'] == alias and not r['decision'] for r in preview_rows)
        assert read(PEOPLE) == before and read(CHAPTER) == chapter
        if publish:
            url = CHAPTER + '/project-updates'
            key = str(uuid4())
            choice = dict(token=item['token'], action='采用称谓', reason='正式称谓',
                          expected_basis_version=chapter['basis_version'])
            for _ in range(2):
                result = post(url + '?project_id=project', request_id=key, groups=[choice])
                assert result['results'][0]['applied']
                assert read(url + '/' + key + '?project_id=project') == result
            updated, = read(PEOPLE)['items']
            assert updated['id'] == person['id'] and updated['attributes']['aliases'] == [alias]
        else:
            post(CHAPTER + '/suggestion-decisions?project_id=project', token=item['token'],
                 action='仅保留本章', reason='局部称谓')
            assert any(r['value'] == alias and r['decision'] == '仅保留本章' for r in read(differences))
            assert read(PEOPLE) == before
        assert read(CHAPTER)['understanding'] == chapter['understanding']
        assert not receipts
    rows = [attributes([s], s.name) for s in received(batches)]
    assert any(r.get('project.decision') == '试算差异' and r['project.differences'] == len(preview_rows)
               for r in rows)
    if publish:
        decisions = [r for r in rows if r.get('request.id') == key]
        assert sorted(r['receipt.reused'] for r in decisions) == [False, True]
        assert all(r['project.applied'] == 1 for r in decisions)
    else:
        assert any(r.get('project.decision') == '仅保留本章' for r in rows)
