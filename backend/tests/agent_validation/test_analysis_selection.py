"""选段受理、实际材料和采用位置按同一份 Unicode 正文核对。"""
from hashlib import sha256
import json
from uuid import uuid4

from fastapi import HTTPException
import pytest

from app.core.contracts.source_analysis import AnalysisInput
from app.schemas.studio.projects import ChapterRead
from app.services.chapters.analysis import merge_classifications
from app.services.chapters.analysis_scope import authorize, gaps, restrict, retain
from app.services.chapters.tasks import SourceAnalysisRequest

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider, task_cap
from .handover import passage
from .test_admission import execute
from .test_owner_correction import call, feedback

LINE = '🌙灯亮。'
TEXT = '序 ' + LINE + '\n第九场 密笺\n' + LINE + ' 尾'
SPANS = [dict(start=a, end=b) for a, b in [(14, 18), (3, 5), (2, 4), (5, 6)]]


def test_selection_authority():
    chapter = ChapterRead(id='chapter', project_id='project', title='夜景', index=1, raw_text=TEXT)
    request = SourceAnalysisRequest(request_id='scope', scope='selection', basis_version=chapter.basis_version,
                                    spans=SPANS)
    assert authorize(chapter, request) == [[2, 6], [14, 18]]
    for change, status in [
        (dict(spans=[]), 422), (dict(spans=[dict(start=6, end=7)]), 422),
        (dict(spans=[*SPANS, dict(start=14, end=21)]), 422),
        (dict(scope='outline'), 422), (dict(basis_version='old'), 409),
    ]:
        with pytest.raises(HTTPException) as error:
            authorize(chapter, SourceAnalysisRequest(**(request.model_dump() | change)))
        assert error.value.status_code == status and error.value.detail


def test_selection_material_and_write_boundary():
    automatic = dict(id='auto-0-20', start=0, end=20, category='背景设定', excerpt=TEXT)
    manual = dict(id='chosen', start=3, end=5, excerpt='灯亮', category='背景设定')
    spans = [[2, 6], [14, 18]]
    inputs = AnalysisInput(raw_text=TEXT, authorized=spans, classifications=[automatic, manual],
                           identities=[], explanations=[], decisions=[dict(reason='密笺')],
                           prior=dict(events=[dict(excerpt='密笺')]))
    masked = restrict(inputs)
    assert masked.raw_text == '  🌙灯亮。        🌙灯亮。  '
    assert masked.classifications == [manual] and not masked.prior and not masked.decisions
    kept = list(retain(inputs.classifications, spans, TEXT))
    assert locations(kept) == [(0, 2, '序 '), (6, 14, '\n第九场 密笺\n'), (18, 20, ' 尾'), (3, 5, '灯亮')]
    assert list(gaps(TEXT, kept, spans)) == [[2, 3], [5, 6], [14, 18]]
    rows = merge_classifications(TEXT, kept, dict(classifications=[
        dict(start=2, end=6, category='剧情正文', excerpt=LINE)]))
    assert manual in rows and list(gaps(TEXT, rows, spans)) == [[14, 18]]


def locations(rows):
    return [(row['start'], row['end'], row['excerpt']) for row in rows]


@pytest.mark.parametrize('tool_cap', [None, 2])
def test_selection(tool_cap):
    note = dict(policy_version=2, source_version=sha256(TEXT.encode()).hexdigest())
    notes = [dict(note, id='all', text='属于夜景'),
             dict(note, id='local', excerpt=LINE, start=14, end=18, text='第二盏'),
             dict(note, id='hidden', excerpt='密笺', start=11, end=13, text='遮蔽注解')]
    answer = json.dumps(dict(classifications=[passage(LINE, '亮灯')] * 2))
    initial = dict(classifications=[dict(excerpt=TEXT[:18], category='背景设定'),
                                    passage('尾', '尾声')])
    invalid = dict(classifications=[passage(LINE + ' ' * 8 + LINE, '跨界')])
    responses = [(json.dumps(initial), 'stop'), (call('search_source', query='灯亮'), 'tool_calls'),
                 (call('submit_events', request='bad', body=invalid), 'tool_calls'), (answer, 'stop')]
    with workload(iter(responses), worker_env=task_cap(tool_cap, 'tools'),
                  provider_handler=provider) as (client, _, calls, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        saved = client.patch(CHAPTER, json=dict(raw_text=TEXT, expected_basis_version=read()['basis_version'],
                                                source_explanations=notes, source_classifications=[
                                                    dict(id='manual', start=3, end=5, excerpt='灯亮', category='背景设定')]))
        assert saved.is_success, saved.text
        endpoint = CHAPTER + '/analysis/tasks'
        worker = launch()
        prior = execute(client, worker, client.post(endpoint, json=dict(request_id='seed')))
        assert prior['status'] == 'succeeded', prior
        before = read()
        preview = client.post(CHAPTER + '/identity-preview', json=dict(raw_text=TEXT)).raise_for_status().json()['data']
        assert preview['understanding']['classifications'] == before['source_classifications']
        assert '密笺' in str(calls[0]) and len(calls) == 1
        # 首读后默认接续会沿用已消耗的一次请求。此对照独立授权选段的查证、拒绝与修正。
        body = dict(request_id='selected', scope='selection', spans=SPANS, basis_version=before['basis_version'],
                    followup=dict(task_id=prior['task_id'], intent='reanalyze_with_new_budget'))
        task = execute(client, worker, client.post(endpoint, json=body))
        assert task['status'] == 'succeeded', task
        first, searched, corrected = [row['request'] for row in calls[1:]]
        assert all(word not in str(calls[1:]) for word in ('第九场', '密笺', '遮蔽注解', '尾声'))
        payload = json.loads(first['messages'][1]['content'])
        assert payload['segment_start'] == 2 and payload['raw_text'] == LINE + ' ' * 8 + LINE
        assert [item['text'] for item in payload['explanations']] == ['属于夜景', '第二盏']
        assert locations(payload['explanations'][1:]) == [(14, 18, LINE)]
        matches = feedback(searched, 'search_source')['matches']
        assert locations(matches) == [(3, 5, '灯亮'), (15, 17, '灯亮')]
        assert all(row['context'] == LINE for row in matches)
        assert '覆盖错误' in feedback(corrected, 'submit_events')['blocked']
        result = task['result']
        assert task['result']['budget']['task']['limits']['tools'] == (tool_cap or 16)
        print(task['task_id'], result['goal'])
        assert result['goal'] == dict(target=[[2, 6], [14, 18]], remaining=[], complete=True,
                                      adopted_events=[[2, 6], [14, 18]])
        assert result['budget']['accepted']['ranges'] == result['goal']['target']
        for layer in ('task', 'operation'):
            used = result['budget'][layer]['used']
            assert (used['requests'], used['tools']) == (3, 2)
        after = read()
        assert result['applied'] and result['adoption'] == dict(before=before['basis_version'],
                                                              after=after['basis_version'])
        expected = [(2, 6, LINE), (14, 18, LINE)]
        assert locations(result['classifications']) == locations(result['events']) == expected
        events = after['understanding']['events']
        assert locations([event for event in events if event['action'] == '亮灯']) == expected
        assert before['understanding']['events'][0] in events
        rows = after['source_classifications']
        assert locations(rows) == [(0, 2, '序 '), (2, 3, '🌙'), (3, 5, '灯亮'), (5, 6, '。'),
                                   (6, 14, '\n第九场 密笺\n'), (14, 18, LINE), (19, 20, '尾')]
        assert rows[2] == before['source_classifications'][1] and rows[-1] == before['source_classifications'][-1]
        assert rows[0]['category'] == rows[4]['category'] == '背景设定'
        assert rows[1]['category'] == rows[3]['category'] == rows[5]['category'] == '剧情正文'
        preview = client.post(CHAPTER + '/identity-preview', json=dict(raw_text=TEXT)).raise_for_status().json()['data']
        assert preview['understanding']['events'] == events and len(calls) == 4


@pytest.mark.parametrize('request_cap', [None, 2])
def test_continuous_draft_selection(request_cap):
    answer = json.dumps(dict(classifications=[passage(LINE, '亮灯')]))
    with workload(iter([(answer, 'stop')]), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        body = dict(request_id='draft', project_id='project', draft_id=str(uuid4()), raw_text=TEXT,
                    scope='selection', spans=[dict(start=14, end=18)])
        endpoint = CHAPTER.removesuffix('/chapter') + '/drafts/analysis/tasks'
        task = execute(client, launch(), client.post(endpoint, json=body))
        assert task['result']['budget']['task']['limits']['requests'] == (request_cap or 3)
        assert task['status'] == 'succeeded', task
        result = task['result']
        print(task['task_id'], result['goal'])
        assert result['goal'] == dict(target=[[14, 18]], remaining=[], complete=True, adopted_events=[])
        assert locations(result['events']) == [(14, 18, LINE)]
        request, = calls
        payload = json.loads(request['request']['messages'][1]['content'])
        assert payload['segment_start'] == 14 and payload['raw_text'] == LINE
        assert '密笺' not in str(request)
