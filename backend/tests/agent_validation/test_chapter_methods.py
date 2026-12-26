"""在正式章入口核对实际使用的方法与恢复计量。"""
import json
import shutil

import pytest

from tests import worker_process
from tests.simplification_baseline import workload, wait_for
from .controlled import CHAPTER, analyze, provider
from .handover import candidate, inputs
from .test_owner_correction import call


@pytest.mark.parametrize("parallel", [False, True])
def test_read_method_twice_after_takeover(parallel):
    first, second = [dict(call('load_source_method')[0], id=key) for key in ('a', 'b')]
    calls = [first, second] if parallel else [first]
    # 接管前后均按实际查证轮次判断。跨轮重复加载没有产生新判断，不得再为此发送。
    with analyze(inputs(True), candidate(), merge_owner=True, rounds=[(calls, 'tool_calls')],
                 interrupt='return-2', delivery='stop' if parallel else 'tool_calls',
                 final_reply=None if parallel else lambda _: [second]) as run:
        initial, followup = run.requests
        assert 'event-reading@1.0.0' in run.first_system
        assert '分别摘录支持和反驳' not in str(initial)
        methods = [m for m in followup['messages'] if m['role'] == 'tool']
        assert [m['tool_call_id'] for m in methods] == [c['id'] for c in calls]
        for method in methods:
            body = method['content']
            assert 'counter-evidence@1.1.0' in body and '示例：甲说门已锁' in body
        if parallel:
            assert run.result['result']['applied']
        else:
            assert run.status['status'] == 'failed' and '无进展' in run.result['error']
            assert run.before == run.after
        for scope in ('task', 'operation'):
            used = run.result['result']['budget'][scope]['used']
            assert used['tools'] == 2
            assert used['input'] == sum(len(json.dumps(r, ensure_ascii=False, separators=(',', ':')).encode())
                                        for r in run.requests)


@pytest.mark.parametrize("case", ["missing", "optional", "changed", "recovered"])
def test_method_package(tmp_path, monkeypatch, case):
    # 只替换隔离 Worker 的部署目录，保持原 API 和业务代码不变。
    shutil.copytree(worker_process.BACKEND / 'app', tmp_path / 'app', ignore=shutil.ignore_patterns('__pycache__'))
    (tmp_path / 'tests').symlink_to(worker_process.BACKEND / 'tests', target_is_directory=True)
    monkeypatch.setattr(worker_process, 'BACKEND', tmp_path)
    methods = tmp_path / 'app/services/chapters/skills'
    required = methods / 'event-reading/SKILL.md'
    optional = methods / 'counter-evidence/SKILL.md'

    def change(path):
        path.write_text(path.read_text().replace('version: 1.', 'version: 2.'))

    def next_round(_request):
        if case == 'changed':
            change(required)
        return call('load_source_method')

    if case == 'missing':
        required.unlink()
    if case == 'optional':
        optional.unlink()
    rounds = [(next_round, 'tool_calls')] if case in ('changed', 'recovered') else []
    rounds.append((json.dumps(candidate(), ensure_ascii=False), 'stop'))
    with workload(iter(rounds), provider_handler=provider) as (client, _, requests, launch):
        def read(path):
            return client.get(path).raise_for_status().json()['data']

        for update in [dict(raw_text=inputs().raw_text), dict(source_identities=[
                dict(row, source='manual', mentioned_only=False) for row in inputs(True).identities])]:
            client.patch(CHAPTER, json=dict(update, expected_basis_version=read(CHAPTER)['basis_version'])).raise_for_status()
        accepted = client.post(CHAPTER + '/analysis/tasks', json={'request_id': case})
        task = '/api/v1/film/tasks/' + accepted.raise_for_status().json()['data']['task_id']
        if case == 'recovered':
            assert launch(interrupt='return-2').wait(timeout=40) == 81
            change(optional)
        worker = launch()
        wait_for(worker, lambda: read(task + '/status')['status'] in {'failed', 'succeeded'})
        result = read(task + '/result')
        print(case, task, result['status'], result['error'], len(requests))
        assert len(requests) == dict(missing=0, optional=1, changed=1, recovered=2)[case]
        if case == 'optional':
            assert result['status'] == 'succeeded'
        else:
            assert result['status'] == 'failed' and '方法' in str(result)
