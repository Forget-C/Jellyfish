"""业务操作的公共装配与调用入口。"""

from .definition import OperationDefinition
from .registry import OperationRegistry

__all__ = ["OperationDefinition", "OperationRegistry"]
