"""按原文坐标核对同称谓身份，禁止混用两人的依据。"""
import json

import pytest
from fastapi import HTTPException

from app.schemas.studio.projects import ChapterRead
from app.services.chapters.analysis_scope import authorize
from app.services.chapters.tasks import SourceAnalysisRequest
from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider, task_cap
from .test_admission import execute
from .test_owner_correction import call, feedback

TEXT = '🌙甲方叫船长。乙方密信称船长。'
PEOPLE = [dict(id=key, name=name, excerpt=name, start=start, end=start + 2,
               source='manual', mentioned_only=False,
               aliases=[dict(start=alias, end=alias + 2, excerpt='船长')])
          for key, name, start, alias in [('a', '甲方', 1, 4), ('b', '乙方', 7, 12)]]


def spans(*starts):
    return [dict(start=i, end=i + 2) for i in starts]


def test_linked_positions():
    chapter = ChapterRead(id='chapter', project_id='project', title='航行', raw_text=TEXT, index=1,
                          understanding=dict(identities=PEOPLE))

    def check(*starts):
        return authorize(chapter, SourceAnalysisRequest(request_id='check', scope='identity',
                         basis_version=chapter.basis_version, spans=spans(*starts)))

    assert check(1, 4) == [[1, 3], [4, 6]]
    assert check(12, 7) == [[7, 9], [12, 14]]
    for invalid in [(1, 12), (9,), ()]:
        with pytest.raises(HTTPException, match='授权'):
            check(*invalid)


@pytest.mark.parametrize('request_cap', [None, 2])
def test_identity_followup(request_cap):
    answer = dict(classifications=[dict(category='背景设定', excerpt=name) for name in ('甲方', '船长')])
    replies = [(call('search_source', query='船长'), 'tool_calls'), (json.dumps(answer), 'stop')]
    with workload(iter(replies), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'], raw_text=TEXT,
                                        source_identities=PEOPLE)).raise_for_status()
        before = read()
        path = CHAPTER + '/analysis/tasks'
        base = dict(scope='identity', basis_version=before['basis_version'])
        for i, selected in enumerate([[], spans(1, 12), [dict(start=0, end=len(TEXT))]]):
            denied = client.post(path, json=dict(base, request_id=f'deny{i}', spans=selected))
            assert denied.status_code == 422 and '授权' in denied.text, denied.text
        assert not calls and read() == before
        chosen, other = before['source_identities']
        assert chosen['aliases'][0]['excerpt'] == other['aliases'][0]['excerpt'] == '船长'
        linked = [dict(start=r['start'], end=r['end']) for r in [chosen, *chosen['aliases']]]
        task = execute(client, launch(), client.post(path, json=dict(base, request_id='local', spans=linked)))
        assert task['status'] == 'succeeded', task
        initial, searched = [row['request'] for row in calls]
        assert '乙方' not in str(calls) and '密信' not in str(calls)
        payload = json.loads(initial['messages'][1]['content'])
        assert payload['raw_text'] == '甲方 船长' and payload['segment_start'] == 1
        match, = feedback(searched, 'search_source')['matches']
        assert (match['start'], match['end'], match['excerpt']) == (4, 6, '船长')
        result = task['result']
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        print(task['task_id'], result['goal'])
        assert result['applied'] and result['goal']['target'] == [[1, 3], [4, 6]]
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert (used['requests'], used['tools']) == (2, 1)
        saved = read()
        assert saved['source_identities'] == before['source_identities']
        for rows in (result['classifications'], saved['source_classifications']):
            assert [(r['start'], r['end'], r['excerpt']) for r in rows] == [(1, 3, '甲方'), (4, 6, '船长')]
        stale = client.post(path, json=dict(base, request_id='stale', spans=linked))
        assert stale.status_code == 409 and len(calls) == 2 and read() == saved


def test_mentions_only_link_their_own_evidence():
    mention = dict(start=3, end=4, excerpt='叫', candidates=[
        dict(target=p['id'], evidence=p['aliases'][0]) for p in PEOPLE])
    state = dict(identities=PEOPLE, source_mentions=[mention],
                 mentions=[dict(start=1, end=3, excerpt='甲方', identity_id='a',
                                clues=[dict(start=0, end=1, quote='🌙')])])
    chapter = ChapterRead(id='chapter', project_id='project', title='航行', raw_text=TEXT, index=1,
                          understanding=state)
    selected = [*spans(1, 4), dict(start=0, end=1), dict(start=3, end=4)]
    body = SourceAnalysisRequest(request_id='check', scope='identity',
                                 basis_version=chapter.basis_version, spans=selected)
    assert authorize(chapter, body) == [[0, 6]]
    mention['needs_review'] = True
    chapter.understanding = state
    body.basis_version = chapter.basis_version
    with pytest.raises(HTTPException, match='授权'):
        authorize(chapter, body)


@pytest.mark.parametrize('request_cap', [None, 2])
def test_draft_identity_positions(request_cap):
    path = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
    draft = dict(scope='identity', project_id='project', draft_id='5e4e826f-43ce-4c19-91db-364b25478a09',
                 raw_text=TEXT, source_identities=PEOPLE)
    answer = dict(classifications=[dict(category='背景设定', excerpt=name) for name in ('乙方', '船长')])
    with workload(iter([(json.dumps(answer), 'stop')]), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        denied = client.post(path, json=dict(draft, request_id='mixed', spans=spans(7, 4)))
        assert denied.status_code == 422 and '授权' in denied.text and not calls
        accepted = client.post(path, json=dict(draft, request_id='second', spans=spans(7, 12)))
        task = execute(client, launch(), accepted)
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        assert task['status'] == 'succeeded', task
        request, = calls
        payload = json.loads(request['request']['messages'][1]['content'])
        assert payload['raw_text'] == '乙方   船长' and payload['segment_start'] == 7
        assert '甲方' not in str(request) and '密信' not in str(request)
        print(task['task_id'], task['result']['goal'])
        assert task['result']['goal']['target'] == [[7, 9], [12, 14]]
