import pytest

from .test_output import inspect_output
from .controlled import analyze, require_evidence
from .handover import inputs


def test_cancel_before_worker():
    with analyze(inputs(), None, delivery='cancel') as run:
        assert run.result['status'] == 'cancelled'
        assert run.content is None
        assert run.result['result'] is run.result['partial_result'] is None
        assert run.before == run.after


def test_provider_error():
    with analyze(inputs(), None, delivery='error') as run:
        assert run.result["status"] == "failed" and run.result["error"]
        assert run.result["error_code"] == "submission_failed"
        assert run.content is None
        assert run.result['result'] is run.result['partial_result'] is None
        assert run.before == run.after


def test_truncated():
    with analyze(inputs(), {'classifications': []}, delivery='length') as run:
        assert run.result["status"] == "failed" and run.result["error"]
        assert run.content == '{"classifications": []'
        assert run.result["error_code"] == "directing_output_invalid"
        assert run.result['result'] is run.result['partial_result'] is None
        assert run.before == run.after
        assert inspect_output(run.content, run.finish) == ('截断', '不可解析', '结构未检')


def test_business_rejection():
    with analyze(inputs(), {'classifications': []}) as run:
        assert run.result['error_code'] == 'directing_output_invalid'
        assert run.result['status'] == 'failed'
        assert run.result['result'] is run.result['partial_result'] is None
        assert run.before == run.after
        assert inspect_output(run.content, run.finish) == ('正常结束', '可解析', 'classifications 为空')


@pytest.mark.parametrize('change,reason', [
    ({'result': None}, '回执缺失'),
    ({'result': dict(task_id='other', status='failed')}, '任务不匹配'),
    ({'status': dict(task_id='one', status='running')}, '任务未完成'),
    ({'after': None}, '章节无法读取'),
    ({'receipts': []}, '实收记录不足'),
    ({'receipts': [dict(request={'messages': []})]}, '实发记录缺失'),
    ({'expected': 'other'}, '响应与预期不符'),
])
def test_evidence_gap(change, reason):
    task = dict(task_id='one', status='failed')
    choice = dict(finish_reason='stop', message=dict(content='{}'))
    receipt = dict(request={'messages': []}, http=200, response=dict(choices=[choice]))
    evidence = dict(task_id='one', status=task, result=task, after={'index': 1},
                    receipts=[receipt], expected='{}', delivery='stop')
    print('仅合成证据对照，业务任务未选择，预期阻止同一响应复核', reason)
    with pytest.raises(AssertionError, match=reason):
        require_evidence(**(evidence | change))
