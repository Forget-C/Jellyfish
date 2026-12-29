"""从应用显式汇集的业务操作定义查找执行入口。"""

from collections.abc import Iterable
from types import MappingProxyType
from typing import Any

from .definition import OperationDefinition


class OperationRegistry:
    """装配时固定映射，调用方只提供操作引用与业务输入。"""

    def __init__(self, definitions: Iterable[OperationDefinition[Any]]) -> None:
        self._definitions = MappingProxyType({
            (item.operation_key, item.operation_version): item for item in definitions
        })

    def lookup(self, operation_key: str, operation_version: int) -> OperationDefinition[Any]:
        """按受理时的键和版本取得业务约定。"""
        return self._definitions[operation_key, operation_version]

    def invoke(self, operation_key: str, operation_version: int, payload: dict[str, object]) -> object:
        """执行一次并直接返回本次输出。"""
        return self.lookup(operation_key, operation_version).invoke(payload)
