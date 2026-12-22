from uuid import uuid4

from app.core.contracts.source_analysis import LocatedEvent

from .controlled import analyze
from .handover import candidate, inputs
from .test_handover import assert_handover


def test_unsaved_draft():
    basis = inputs(True)
    prior = candidate()
    prior['classifications'][0]['events'][0]['action'] = '工程师留在车间外'
    draft_id = str(uuid4())
    with analyze(basis, candidate(), merge_owner=True, prior_answer=prior, draft_id=draft_id, shared=True) as run:
        assert run.before['manual_decisions']
        assert run.before['understanding']['events'][0]['action'] == '工程师留在车间外'
        assert run.after == run.before
        print('正式章节及历史未变')
        assert run.result['status'] == 'succeeded'
        result = run.result['result']
        assert result and result.get('draft_id') == draft_id, '缺少本次草稿成果'
        assert result['chapter_id'] == 'chapter' and result['project_id'] == 'project'
        assert ''.join(row['excerpt'] for row in result['classifications']) == basis.raw_text
        assert_handover(basis, [LocatedEvent.model_validate(event) for event in result['events']])
        print('任务成功，四项事件归属未保存草稿', draft_id)
