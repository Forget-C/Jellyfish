"""从应用显式汇集的业务操作定义查找执行入口。"""

from collections.abc import Iterable, Mapping
from inspect import signature
from types import MappingProxyType
from typing import Any

from pydantic import BaseModel

from .definition import OperationDefinition
from .feedback import FeedbackBinding


def _check_version(key: str, version: int) -> None:
    # Python 中 True、1.0 与 1 可命中同一个字典键。
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise ValueError(f"invalid_version: {key}")


class OperationRegistry:
    """装配时固定映射，调用方只提供操作引用与业务输入。"""

    def __init__(self, definitions: Iterable[OperationDefinition[Any]]) -> None:
        entries: dict[tuple[str, int], OperationDefinition[Any]] = {}
        for item in definitions:
            if not isinstance(item.operation_key, str) or not item.operation_key.strip():
                raise ValueError("invalid_key")
            _check_version(item.operation_key, item.operation_version)
            for role, model in (("input", item.input_model), ("output", item.output_model)):
                if role == "output" and model is None:
                    continue
                if not isinstance(model, type) or model is BaseModel or not issubclass(model, BaseModel):
                    raise ValueError(f"invalid_{role}_model: {item.operation_key}@{item.operation_version}")
            ref = item.operation_key, item.operation_version
            if ref in entries:
                raise ValueError(f"duplicate_operation: {item.operation_key}@{item.operation_version}")
            try:
                signature(item.execute).bind(*((None, None) if item.feedback else (None,)))
            except (TypeError, ValueError):
                raise ValueError(f"invalid_executor: {item.operation_key}@{item.operation_version}") from None
            for action, handler in item.actions.items():
                try:
                    signature(handler).bind(None)
                except (TypeError, ValueError):
                    raise ValueError(
                        f"invalid_action: {item.operation_key}@{item.operation_version} {action}"
                    ) from None
            entries[ref] = item
        self._definitions = MappingProxyType(entries)

        self._keys = frozenset(key for key, _ in entries)

    def lookup(
        self, operation_key: str, operation_version: int | None = None
    ) -> OperationDefinition[Any]:
        """只接受已登记的明确版本，旧记录缺少版本时不可恢复执行。"""
        if operation_key not in self._keys:
            raise ValueError(f"unknown_operation: {operation_key}")
        if operation_version is None:
            raise ValueError(f"missing_version: {operation_key}")
        _check_version(operation_key, operation_version)
        definition = self._definitions.get((operation_key, operation_version))
        if definition is None:
            raise ValueError(f"unsupported_version: {operation_key}@{operation_version}")
        return definition

    def invoke(
        self, operation_key: str, operation_version: int | None, payload: Mapping[str, object],
        *, feedback: FeedbackBinding | None = None,
    ) -> object:
        """执行一次并直接返回本次输出。"""
        return self.lookup(operation_key, operation_version).run_validated(payload, feedback)

    @classmethod
    def assemble_pair(
        cls,
        api: Iterable[OperationDefinition[Any]],
        worker: Iterable[OperationDefinition[Any]],
    ) -> tuple["OperationRegistry", "OperationRegistry"]:
        """核对两端显式声明后整体返回，执行器和动作实现由各端注入。"""
        left, right = cls(api), cls(worker)
        entries, targets = left._definitions, right._definitions
        gaps = [
            f"worker_missing: {key}@{version}"
            for key, version in sorted(entries.keys() - targets.keys())
        ]
        gaps.extend(
            f"api_missing: {key}@{version}"
            for key, version in sorted(targets.keys() - entries.keys())
        )
        if gaps:
            raise ValueError(", ".join(gaps))
        for ref, expected in entries.items():
            actual = targets[ref]
            mismatch = expected.mismatch(actual)
            if mismatch:
                raise ValueError(f"capability_mismatch: {ref[0]}@{ref[1]} {mismatch}")
        return left, right
