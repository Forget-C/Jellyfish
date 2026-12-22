import pytest

from app.core.contracts.source_analysis import AnalysisInput, Reading
from app.services.directing.errors import DirectingOutputError

from .controlled import analyze
from .handover import validate
from .test_coverage import SOURCE, ORDER, TITLE, BODY, END, FULL, coverage_answer


def test_location_control():
    with analyze(AnalysisInput(raw_text=SOURCE, identities=[], classifications=[], explanations=[], decisions=[]),
                 coverage_answer(ORDER)) as run:
        assert run.result['status'] == 'succeeded'
        assert run.result['result']['applied']
        assert run.after['understanding']['analyzed']
        assert [(row.start, row.end) for row in replay(run).classifications] == FULL


def replay(run):
    assert run.before['understanding'] is None
    basis = AnalysisInput.model_validate(run.payload)
    assert not (basis.authorized or basis.identities or basis.classifications or basis.decisions or basis.prior)
    Reading.model_validate_json(run.content)
    print('同一响应复核，结构通过，全文定位，无预置身份')
    return validate(basis, run.content)


def test_duplicate():
    with analyze(AnalysisInput(raw_text=SOURCE, identities=[], classifications=[], explanations=[], decisions=[]),
                 coverage_answer([TITLE, '近景', '3秒', BODY, TITLE, END])) as run:
        assert run.result['status'] == 'failed'
        assert run.result['error']
        assert run.result['result'] is run.result['partial_result'] is None
        assert run.before['understanding'] is run.after['understanding'] is None
        assert not run.after['understanding_unsaved']
        with pytest.raises(DirectingOutputError) as rejection:
            replay(run)
        print('同一响应定位拒绝', rejection.value)
        assert first_conflict(run.content) == (1, '近景', '门开。')
        print('人工对照，首行 [0,8) 已覆盖近景 [3,5) 和时长 [6,8)，应接门开。 [9,12)。'
              '第三行也有同文。后续定位和内部执行轨迹未验证。独立合成任务，不归因于第 80 票首轮。')


def first_conflict(content):
    rows = Reading.model_validate_json(content).classifications
    return next((index, row.excerpt, expected) for index, (row, expected) in enumerate(zip(rows, ORDER))
                if row.excerpt != expected)
