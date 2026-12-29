"""对已获准查阅的受理事实判断后续动作，不创建任务或调用执行器。"""

from collections.abc import Mapping
from dataclasses import dataclass

from .registry import OperationRegistry
from .definition import encode_intent
from .snapshot import InputSnapshot
from .submission import TrustedContext, validate_submission


@dataclass(frozen=True, slots=True)
class Receipt:
    """原受理回执，即使已无执行快照仍可核实。"""

    task_id: str
    request_id: str
    receipt_id: str


@dataclass(frozen=True, slots=True)
class TaskPlan:
    """允许继续的任务身份、固定输入与累计归属，不代表已受理。"""

    task_id: str
    snapshot: InputSnapshot
    usage_root: str | None
    retry_of_task_id: str | None = None


@dataclass(frozen=True, slots=True)
class AcceptedTask:
    """由业务提供原受理事实与适用累计归属，查阅权限由入口核实。"""

    receipt: Receipt
    snapshot: InputSnapshot | None
    usage_root: str | None = None

    def find(self, request_id: str) -> Receipt:
        """按已授权范围内的原请求查回。"""
        if request_id != self.receipt.request_id:
            raise ValueError("unknown_request")
        return self.receipt

    def _original(self) -> InputSnapshot:
        if self.snapshot is None or self.snapshot.request_id != self.receipt.request_id:
            raise ValueError("missing_original_basis")
        return self.snapshot

    def replay(self, context: TrustedContext, request: Mapping[str, object]) -> Receipt:
        """同标识还须匹配原授权范围与原意图，无需再次解析执行参数。"""
        data = validate_submission(context, request)
        receipt = self.find(data.request_id)
        original = self._original()
        if context != original.context or encode_intent(data.payload) != original.intent:
            raise ValueError("intent_conflict")
        return receipt

    def _continuation(self, registry: OperationRegistry, approved: bool, *, resume: bool) -> InputSnapshot:
        if approved is not True:
            raise ValueError("action_denied")
        original = self._original()
        operation = registry.lookup(original.context.operation_key, original.context.operation_version)
        if resume:
            operation.require_action("resume")
        return original

    def resume(self, registry: OperationRegistry, *, approved: bool) -> TaskPlan:
        """业务已复核本次恢复权限、原依据有效性与可用断点。"""
        original = self._continuation(registry, approved, resume=True)
        return TaskPlan(self.receipt.task_id, original, self.usage_root)

    def _require_new_task(self, task_id: str) -> None:
        if not task_id.strip() or task_id == self.receipt.task_id:
            raise ValueError("new_task_required")

    def retry(self, registry: OperationRegistry, task_id: str, *, approved: bool) -> TaskPlan:
        """业务单独核准重试后，关联新任务并沿用原累计。"""
        self._require_new_task(task_id)
        original = self._continuation(registry, approved, resume=False)
        return TaskPlan(task_id, original, self.usage_root, self.receipt.task_id)

    def redo(
        self, registry: OperationRegistry, task_id: str, fresh: InputSnapshot, *, approved: bool,
    ) -> TaskPlan:
        """业务重新授权新请求并固定新输入，展示、版本及解析差异不能代替新意图。"""
        if approved is not True:
            raise ValueError("action_denied")
        self._require_new_task(task_id)
        original = self._original()
        if fresh.request_id == original.request_id:
            raise ValueError("new_request_required")
        if fresh.intent == original.intent:
            raise ValueError("new_intent_required")
        registry.lookup(fresh.context.operation_key, fresh.context.operation_version)
        return TaskPlan(task_id, fresh, None)
