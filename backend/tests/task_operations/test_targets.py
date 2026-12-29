"""B-02、F-03。内存接收方只演示业务如何解释当次结果，不模拟事务。"""

from dataclasses import dataclass, field

from pydantic import BaseModel, PrivateAttr

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.feedback import Claim, FeedbackBinding
from app.core.contracts.task_operations.snapshot import capture_input
from app.core.contracts.task_operations.submission import TrustedContext, invoke_submission
from tests.task_operations.evidence import rejected


class Material(BaseModel):
    source_ref: str
    _destination: str = PrivateAttr()

    def model_post_init(self, context: object) -> None:
        if not isinstance(context, str):
            raise ValueError("missing_destination")
        self._destination = context

    @property
    def destination(self) -> str:
        return self._destination


@dataclass(frozen=True)
class Result:
    original: str
    receipt: str


@dataclass
class Receiver:
    collection: str
    candidates: list[str] = field(default_factory=list)
    current: str | None = None
    complete: bool = False

    def receive(self, original: str) -> Result:
        self.candidates.append(original)
        return Result(original, f"{self.collection}/{len(self.candidates)}")


def context_for(operation: str, target: str) -> TrustedContext:
    return TrustedContext(
        tenant_id="t1", user_id="u1", source="editor", project_id="p1",
        operation_key=operation, operation_version=1, target=target,
    )


def request_for(operation: str, source: str) -> dict[str, object]:
    return {
        "operation_key": operation, "operation_version": 1, "request_id": f"req-{source}",
        "task_type": "single", "payload": {"source_ref": source},
    }


def test_video_delivery_uses_verified_destination_and_preserves_original() -> None:
    canvas = Receiver("takes")
    asset = Receiver("versions")
    destinations = {"canvas/1": canvas, "asset/2": asset}

    def generate(data: Material) -> Result:
        return destinations[data.destination].receive(f"file/{data.source_ref}")

    registry = OperationRegistry([OperationDefinition("render", 1, Material, generate)])
    result = invoke_submission(
        registry, context_for("render", "canvas/1"), request_for("render", "clip1")
    )
    assert canvas.candidates == ["file/clip1"]
    assert canvas.current is None and not canvas.complete
    assert not asset.candidates

    snapshot = capture_input(
        registry, context_for("render", "asset/2"), request_for("render", "clip2"),
        {"source_ref": "clip2"},
    )
    assert snapshot.invoke(registry) == Result("file/clip2", "versions/1")
    assert asset.candidates == ["file/clip2"]
    assert canvas.candidates == ["file/clip1"]
    canvas.current = canvas.candidates[0]
    assert canvas.current == "file/clip1" and not canvas.complete
    canvas.current = "file/other"
    assert result == Result("file/clip1", "takes/1")
    assert canvas.current != canvas.candidates[0]


def test_chapter_preview_is_consumed_once_and_edits_leave_candidate_intact() -> None:
    chapter = Receiver("drafts", current="星光照着湖面")
    scopes = {"selection": "星光", "whole": chapter.current or ""}

    def analyze(data: Material) -> int:
        return len(scopes[data.destination])

    def simplify(data: Material) -> Result:
        return chapter.receive(scopes[data.destination][:2])

    registry = OperationRegistry([
        OperationDefinition("analyze", 1, Material, analyze),
        OperationDefinition("simplify", 1, Material, simplify),
    ])
    for scope, length in (("selection", 2), ("whole", 6)):
        assert invoke_submission(
            registry, context_for("analyze", scope), request_for("analyze", scope)
        ) == length
    assert chapter.candidates == []

    result = invoke_submission(
        registry, context_for("simplify", "whole"), request_for("simplify", "chapter1")
    )
    assert chapter.current == "星光照着湖面"
    assert chapter.candidates == ["星光"]
    chapter.current = chapter.candidates[0]
    assert not chapter.complete
    chapter.current = "湖上星光"
    chapter.complete = True
    assert chapter.complete and chapter.current != chapter.candidates[0]
    assert result == Result("星光", "drafts/1")


def test_target_cannot_borrow_another_destinations_feedback() -> None:
    context = context_for("render", "canvas/1")
    claim = Claim(context, "req-1", "worker", "round1", frozenset({"stage"}))
    binding = FeedbackBinding(claim, lambda: claim, lambda *_: None)
    calls: list[str] = []
    operation = OperationDefinition(
        "render", 1, Material, lambda data, _: calls.append(data.destination),
        feedback=frozenset({"stage"}),
    )
    with rejected(ValueError, match="feedback_denied"):
        operation.run_validated({"source_ref": "clip"}, binding, target="asset/2")
    assert not calls
