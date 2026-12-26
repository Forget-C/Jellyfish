"""正式章独立重做与关联重试的公开回执。"""
from hashlib import sha256

import pytest

from tests.simplification_baseline import workload
from .controlled import CHAPTER, prepare_chapter, provider
from .handover import candidate, inputs
from .test_admission import execute
from .test_owner_correction import call


@pytest.mark.parametrize("unknown", ["retry", "reanalyze_with_new_budget", None])
def test_reanalysis(unknown):
    turns = [(call("submit_events", request="initial", body=candidate()), "tool_calls")]
    replies = [(None, 503)] + turns if unknown else turns * 2
    with workload(iter(replies), provider_handler=provider) as (client, _, receipts, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        def submit(key, **fields):
            return client.post(CHAPTER + "/analysis/tasks", json=dict(request_id=key, **fields))

        basis = inputs(True)
        note = dict(id="manual", policy_version=2, excerpt="", text="合成章节",
                    source_version=sha256(basis.raw_text.encode()).hexdigest())
        prepare_chapter(client, read, basis, note, True)
        client.patch("/api/v1/llm/models/model", json=dict(capability_profile=dict(max_output_tokens=4096))).raise_for_status()
        worker = launch()
        first = execute(client, worker, submit("first"))
        current = first
        if unknown:
            assert first["status"] == "failed"
            retry = dict(task_id=first["task_id"], intent=unknown, accept_duplicate_charge=True)
            args = {}
            if unknown != "retry":
                args = dict(scope="full", basis_version=read(CHAPTER)["basis_version"])
                changed = dict(args, scope="selection", spans=[dict(start=0, end=8)])
                denied = submit("changed", followup=retry, **changed)
                assert denied.status_code == 409 and "未核实" in denied.text
                assert submit("retry", followup=dict(retry, accept_duplicate_charge=False), **args).status_code == 409
            current = execute(client, worker, submit("retry", followup=retry, **args))
        print(first["task_id"], current["task_id"], current["status"], current.get("error"), len(receipts))
        assert current["result"]["applied"]
        saved = read(CHAPTER)
        assert saved["understanding"]["events"] == current["result"]["events"]
        redo = dict(task_id=current["task_id"], intent="reanalyze_with_new_budget")
        scope = dict(scope="full", basis_version=saved["basis_version"])
        assert submit("other", **scope).status_code == 409
        assert submit("first").raise_for_status().json()["data"]["task_id"] == first["task_id"]
        response = submit("redo", followup=redo, **scope)
        if unknown:
            assert response.status_code == 409 and "未核实" in response.text
            assert current["result"]["budget"]["operation"]["used"]["requests"] == (2 if unknown == "retry" else 1)
            if unknown == "retry":
                assert current["result"]["goal"]["verify"][first["task_id"]]["call_id"]
            assert read(CHAPTER) == saved
            assert submit("redo", **scope, followup=dict(redo, accept_duplicate_charge=True)).status_code == 409
            assert len(receipts) == 2
        else:
            new = execute(client, worker, response)
            print(new["task_id"], new.get("error"), len(receipts))
            assert new["result"]["applied"], new.get("error")
            assert new["result"]["budget"]["operation"]["used"]["requests"] == 1
            assert new["task_id"] != first["task_id"]
            assert new["result"]["goal"]["adopted_events"] == [[0, 8], [8, 22], [22, 34], [34, 46]]
            assert read(CHAPTER)["understanding"]["events"] == new["result"]["events"]
            replay = submit("redo", followup=redo, **scope).raise_for_status()
            assert replay.json()["data"]["task_id"] == new["task_id"]
            assert len(receipts) == 2
        assert read("/api/v1/film/tasks/" + first["task_id"] + "/result") == first


def test_full_finishes_on_verified_single_event():
    from .handover import passage

    text = '雨停了。'
    body = dict(classifications=[passage(text, '雨停了')])
    rounds = [(call('submit_events', request='one', body=body), 'tool_calls'), ('{"done":true}', 'stop')]
    with workload(iter(rounds), provider_handler=provider) as (client, _, receipts, launch):
        def read():
            return client.get(CHAPTER).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read()['basis_version'])).raise_for_status()
        request = dict(request_id='full', scope='full', basis_version=read()['basis_version'])
        result = execute(client, launch(), client.post(CHAPTER + '/analysis/tasks', json=request))
        assert result['result']['goal']['complete']
        assert result['result']['events'] == read()['understanding']['events']
        assert len(receipts) == result['result']['budget']['task']['used']['requests'] == 1
