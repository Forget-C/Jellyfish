"""绑定本轮调用与可选业务交付，不持有任务终态或事务。"""

from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from typing import Literal

from .definition import ExecutionFailure
from .feedback import Claim, FeedbackBinding, Waiting
from .registry import OperationRegistry
from .remote import RemoteReceipt
from .submission import TrustedContext, invoke_submission

Action = Literal["deliver", "cleanup"]


@dataclass(frozen=True, slots=True)
class Delivery:
    """任务侧仅在首次转换时返回业务复核后的当前目标资格，否则返回 None。"""

    binding: FeedbackBinding
    first_transition: Callable[[Claim, Action], Claim | None]
    deliver: Callable[[str, object], None] | None = None
    cleanup: Callable[[str], None] | None = None

    def _approved(self, action: Action) -> bool:
        self.binding.require(frozenset({action}))
        claim = self.binding.claim
        if self.first_transition(claim, action) != claim:
            return False
        self.binding.require(frozenset({action}))
        return True

    def invoke(
        self, registry: OperationRegistry, context: TrustedContext, request: Mapping[str, object],
    ) -> object:
        """只传递本次调用的有效结果。"""
        self.binding.require(frozenset())
        operation = registry.lookup(context.operation_key, context.operation_version)
        if operation.incremental and (
            self.deliver is not None or self.cleanup is not None
        ):
            raise ValueError("incremental_delivery")
        try:
            result = invoke_submission(registry, context, request, feedback=self.binding)
        except ExecutionFailure:
            self._fail(context)
            raise
        if isinstance(result, Awaitable):
            return self._complete(context, result)
        return self._finish(context, result)

    async def _complete(self, context: TrustedContext, pending: Awaitable[object]) -> object:
        try:
            result = await pending
        except ExecutionFailure:
            self._fail(context)
            raise
        return self._finish(context, result)

    def _fail(self, context: TrustedContext) -> None:
        if self.cleanup is not None and self._approved("cleanup"):
            self.cleanup(context.target)

    def _finish(self, context: TrustedContext, result: object) -> object:
        # 回执即便带有下载引用也不是本次可交付的业务输出。
        if isinstance(result, (Waiting, RemoteReceipt)):
            return result
        if self.deliver is not None and self._approved("deliver"):
            self.deliver(context.target, result)
        return result
