"""Measure equivalent chapter edits at the worker's model boundary."""
import json
from time import perf_counter

import pytest

from tests.chapter_save import save_chapter
from tests.test_chapter_one_shot_tasks import (
    _MockChatModel, chapter_task_client, execute_chapter_tasks,
)


@pytest.mark.parametrize('scope', ['full', 'update'])
@pytest.mark.parametrize('edit, revised', [
    ('reference', ['雨停。', '乙说她走了。', '来者是丙。']),
    ('reveal', ['雨停。', '乙说他走了。', '来者是丁。']),
    ('rewrite', ['风起。', '戊说她来了。', '访客是己。']),
])
async def test_revision_context(chapter_task_client, monkeypatch, edit, revised, scope):
    client, sessions = chapter_task_client
    path = client.chapter_path
    original = ['雨停。', '乙说他走了。', '来者是丙。']
    calls = []

    for phase, lines in [('first', original), (edit, revised)]:
        start = perf_counter()
        text = ''.join(lines)
        saved = await save_chapter(client, path, json=dict(raw_text=text))
        saved.raise_for_status()
        options = {} if phase == 'first' else dict(
            scope=scope,
            basis_version=saved.json()['data']['basis_version'])
        if options and scope == 'update':
            options['spans'] = [dict(start=0, end=len(text))]
        response = await client.post(path + '/analysis/tasks', json=dict(request_id=phase, **options))
        assert response.status_code == 201, response.text
        selected = [line for line in lines if phase == 'first' or scope == 'full' or line not in original]
        await execute_chapter_tasks(sessions, monkeypatch, None,
                                    model_factory=measured_model(calls, selected, phase == 'first'))
        chapter = (await client.get(path)).json()['data']
        assert [row['excerpt'] for row in chapter['source_classifications']] == lines
        reference, = chapter['understanding']['references']
        assert reference['excerpt'] == lines[1][2] and reference['certainty'] == '未知'
        retained = calls[-1]['extra'].pop('classifications', [])
        assert all(row['excerpt'] in lines for row in retained)
        assert calls[-1]['extra'] == {}
        if scope == 'update':
            assert not retained
        assert calls[-1]['tool_bytes'] == 0
        assert calls[-1]['source'] == ''.join(selected)
        print(scope, phase, calls[-1], round((perf_counter() - start) * 1000))
    assert len(calls) == 2


def measured_model(calls, selected, first):
    rows = []
    for line in selected:
        row = dict(excerpt=line, category='剧情正文')
        if line.startswith(('乙', '戊')):
            row['references'] = [dict(excerpt=line[2], targets=[], certainty='未知',
                                      role='动作主体', reason='未交代所指')]
        rows.append(row)
    output = json.dumps(dict(classifications=rows), ensure_ascii=False)

    class Model(_MockChatModel):
        def _generate(self, prompts, **kwargs):
            args = json.loads(prompts[-1].content)
            if first:
                assert {t['function']['name'] for t in kwargs['tools']} == {
                    'load_source_method', 'search_source', 'submit_events', 'edit_event', 'event_progress'}
            else:
                assert not kwargs.get('tools')
            calls.append(dict(source=args.pop('raw_text'),
                              extra={k: v for k, v in args.items() if v and k != 'segment_start'},
                              input_bytes=sum(len(m.content.encode()) for m in prompts),
                              output_bytes=len(output.encode()),
                              tool_bytes=sum(len(m.content.encode()) for m in prompts if m.type == 'tool')))
            return super()._generate(prompts, **kwargs)

    return lambda **_: Model(output)
