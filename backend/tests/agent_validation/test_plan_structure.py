"""主动授权结构建议，核对实际工具回读、正式顺序和采用时外发。"""
import json
from uuid import uuid4


from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


def test_structure():
    assert not (BACKEND / ".env").exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id="mill", location="工厂", items=[dict(id="dawn", kind="action", text=TEXT)])]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()["basis_version"],
                                                       structured_script=dict(scenes=scenes))))
        path = CHAPTER + "/shooting-plans/" + str(uuid4())
        token = str(uuid4())
        save = dict(edit_token=token, name="清晨", basis_version=chapter["basis_version"])
        flash = dict(ordinal=1, position="门外闪光", start=1, duration=0.2, replay=False)
        direction = dict(cues=dict(dawn=dict(count=1, after="", placements=[flash])))
        data(client.put(path, json=dict(save, revision=0, direction=direction)))
        shot = dict(id=str(uuid4()), item_ids=["dawn"], intent="保留人工版本", picture="微光", technique="人工全景", duration=4)
        plan = data(client.put(path, json=dict(save, revision=1, add_shot=shot)))
        source = plan["shot_designs"][shot["id"]][0]["source"]
        choice = dict(source=source, note="只闪一次", status="here", shot_id=shot["id"])
        data(client.put(path, json=dict(save, revision=2, apply_design=choice)))
        ids = [str(uuid4()) for _ in range(3)]
        parts = [dict(shot, id=k, duration=2) for k in ids[:2]]
        split = dict(shot_id=shot["id"], kind="time", note="切到窗边", parts=parts)
        data(client.put(path, json=dict(save, revision=3, split_shot=split)))
        initial = data(client.put(path, json=dict(save, revision=4, add_shot=dict(shot, id=ids[2], picture="范围外人工稿"))))
        proposal = dict(shot_id=ids[1], reason="切到窗边时", source=source, seconds=0.5)
        replies.queue.extend([(lookup, "tool_calls"), (json.dumps(proposal), "stop")])
        request = dict(edit_token=token, request_id=str(uuid4()), revision=5, storyboard=True, target="mill",
                       structure=dict(action="cue", ids=ids[:2]))
        url = path + "/direction-tasks"
        for patch in (dict(shot_review=dict(focus="all")), dict(storyboard=False), dict(wait_for_scene="mill"), dict(redo=True),
                      dict(structure=dict(action="cue", ids=ids[::2]))):
            assert client.post(url, json=dict(request, **patch)).status_code == 422
        task = execute(client, worker, client.post(url, json=request))
        assert task["status"] == "succeeded", task.get("error")
        assert task["result"]["structure"] == proposal
        assert data(client.get(path)) == initial
        assert len(receipts) == 3 and "范围外人工稿" not in json.dumps(receipts[1:], ensure_ascii=False)
        assert "人工全景" in receipts[-1]["request"]["messages"][-1]["content"]
        assert client.put(path, json=dict(save, revision=5, adopt_draft=task["task_id"])).status_code == 409
        adopted = data(client.put(path, json=dict(save, revision=5, adopt_structure=task["task_id"])))
        rows = [adopted["shot_designs"][key][0] for key in ids]
        assert [row["status"] for row in rows] == [None, "here", None]
        assert rows[1]["cue_start"] == 0.5
        assert len(receipts) == 3
        assert client.put(path, json=dict(save, revision=6, adopt_structure=task["task_id"])).status_code == 409
        assert rows[1]["note"] == "只闪一次"
        assert client.post(url, json=dict(request, request_id=str(uuid4()), revision=6)).status_code == 409

        def propose(action, selected, value, success=True):
            body = dict(request, revision=data(client.get(path))["revision"], request_id=str(uuid4()),
                        structure=dict(action=action, ids=selected))
            replies.queue.extend([(lookup, "tool_calls"), (json.dumps(value), "stop")])
            before = data(client.get(path))
            result = execute(client, worker, client.post(url, json=body))
            assert data(client.get(path)) == before
            assert result["status"] == ("succeeded" if success else "failed"), result.get("error")
            if not success:
                return None
            count = len(receipts)
            updated = data(client.put(path, json=dict(save, revision=body["revision"], adopt_structure=result["task_id"])))
            assert len(receipts) == count
            return updated["shots"]

        def at(index, **values):
            return dict(shot_id=ids[index], reason="节奏衔接", **values)

        propose("move", ids[:2], at(2, destination=ids[0]), False)
        propose("merge", ids, at(0, second=ids[2]), False)
        propose("delete", ids, at(1), False)
        propose("split", ids, at(0, seconds=1, technique="改拍法"), False)
        moved = propose("move", ids[:2], at(1, destination=ids[0]))
        assert [row["id"] for row in moved] == [ids[1], ids[0], ids[2]]
        merged = propose("merge", ids[1::-1], at(1, second=ids[0]))
        assert len(merged) == 2 and merged[0]["duration"] == 4
        ids[0] = merged[0]["id"]
        split = propose("split", ids[:1], at(0, seconds=1))
        assert [row["duration"] for row in split] == [1, 3, 4]
        added = propose("add", ids[2:], at(2, picture="补空厂远景", seconds=1))
        assert len(added) == 4 and added[-1]["picture"] == "补空厂远景"
        ids.append(added[-1]["id"])
        deleted = propose("delete", ids[-1:], at(-1))
        assert deleted == split
