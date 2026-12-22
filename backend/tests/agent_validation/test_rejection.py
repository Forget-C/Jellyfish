import json

import pytest
from pydantic import ValidationError

from app.core.contracts.source_analysis import AnalysisInput, Reading
from app.services.chapters.source_lookup import SourceLookup
from app.services.directing.errors import DirectingOutputError

from .controlled import analyze
from .handover import candidate, inputs, validate
from .structure import compound, problems


@pytest.mark.parametrize('existing', [False, True], ids=['first', 'existing'])
def test_structure_rejection(existing):
    basis = inputs(existing)
    with analyze(basis, compound(), merge_owner=existing, prior_answer=candidate() if existing else None) as run:
        assert bool(run.before['manual_decisions']) == existing
        assert bool((run.before['understanding'] or {}).get('analyzed')) == existing
        assert run.result['status'] == 'failed' and run.result['error_code'] == 'directing_output_invalid'
        assert run.result['result'] is None
        assert run.before['understanding'] == run.after['understanding']
        assert run.before['understanding_unsaved'] == run.after['understanding_unsaved']
        assert run.result['partial_result'] is None
        assert run.before['source_classifications'] == run.after['source_classifications']
        basis = AnalysisInput(
            raw_text=run.before['raw_text'], identities=run.before['source_identities'],
            explanations=run.payload['explanations'], classifications=run.before['source_classifications'],
            decisions=run.before['manual_decisions'] or [],
            authorized=[[0, len(run.before['raw_text'])]] if existing else [])
        assert json.loads(SourceLookup(basis).prompt) == run.payload, '输入不同，仅可作其他对照，无法确认定位'
        print('公开任务失败，无成果，理解和保存历史不变。独立复核本次实发候选')
        response = json.loads(run.content)
        with pytest.raises(ValidationError) as error:
            Reading.model_validate_json(run.content)
        print(error.value)
        assert response['classifications'][1]['references_note'] == '以下摘录按原文排列'
        assert problems(response) == {
            (1, 0, 0): ('来源缺失',),
            (1, 0, 1): ('目标缺失',),
            (1, 0, 2): ('来源缺失', '目标缺失'),
            (3, 0, 0): ('目标缺失',),
        }
        with pytest.raises(DirectingOutputError):
            validate(basis, run.content)
        print('整章结构拒绝符合预期，定位须先通过 Reading，故未进入')
