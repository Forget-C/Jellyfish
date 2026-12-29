"""只授权本轮的材料不得通过配对讨论再次发送。"""
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.schemas.plan_assistant import PlanDiscussion, PlanExchange
from app.services.chapters.plan_assistant import discussion_messages


def test_only_plain_discussion_reaches_next_turn():
    common = dict(revision=1, scene_id="s", department="art", text="问题")
    turns = [
        PlanExchange(label="位置", model_id="test", skills=[], reply=reply, command=PlanDiscussion(
            request_id=uuid4(), **common, **extra))
        for reply, extra in [
            ("普通讨论", {}),
            ("原文查证", {"upstream_version": "a" * 64}),
            ("借用文字", {"borrow": dict(kind="card", chapter_id="chapter", canvas_id="a",
                                   revision=2, card_id="t")}),
        ]
    ]
    assert [message.content for message in discussion_messages(turns)] == ["位置\n问题", "普通讨论"]


def test_borrow_only_one_saved_source():
    common = dict(request_id=uuid4(), revision=1, scene_id="s", department="art", text="问题")
    scene = dict(kind="scene", chapter_id="chapter", plan_id=str(uuid4()), revision=2, scene_id="s2")
    assert PlanDiscussion(**common, borrow=scene).borrow.scene_id == "s2"
    with pytest.raises(ValidationError):
        PlanDiscussion(**common, borrow=scene, upstream_version="a" * 64)
    with pytest.raises(ValidationError):
        PlanDiscussion(**common, upstream_version="invalid")
    with pytest.raises(ValidationError):
        PlanDiscussion(**common, borrow={**scene, "text": "冒充原文"})
    with pytest.raises(ValidationError):
        PlanDiscussion(**common, borrow=scene, role_reference=dict(participant_id="a", item_id="b", details=True))


def test_history_identifies_one_exchange_without_client_supplied_reply():
    common = dict(request_id=uuid4(), revision=1, scene_id="s", department="art", text="问题")
    ref = dict(kind="exchange", chapter_id="c", plan_id=uuid4(), request_id=uuid4())
    assert PlanDiscussion(**common, borrow=ref).borrow.request_id == ref["request_id"]
    with pytest.raises(ValidationError):
        PlanDiscussion(**common, borrow={**ref, "reply": "伪造"})


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ["attachments", "canvas_references"])
async def test_followups_cannot_republish_borrowed_material(tmp_path, source):
    from app.models.canvas_assistant import CanvasAssistantTurn
    from app.services.chapters.plan_assistant import own_canvas_discussion
    from tests.directing.test_store import scoped_database

    async with scoped_database(tmp_path) as sessions, sessions() as db:
        turns = [CanvasAssistantTurn(sequence=i, execution_progress={"initiator": "admin"},
                                     text="问题", reply=reply)
                 for i, reply in enumerate(["普通讨论", "借用内容", "转述借用内容"], 1)]
        setattr(turns[1], source, [{"id": "private"}])
        safe = own_canvas_discussion(db, turns)
        assert safe == turns[:1]
        assert [msg.content for msg in discussion_messages([], safe)] == ["画布讨论 · 仅供参考\n问题", "普通讨论"]
