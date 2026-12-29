"""为拒绝断言保留同一次调用的实际原因。"""

from contextlib import contextmanager
from contextvars import ContextVar

import pytest

reasons: ContextVar[list[str] | None] = ContextVar("reasons", default=None)


@contextmanager
def rejected(exception, *, match=None):
    with pytest.raises(exception, match=match) as caught:
        yield caught
    if (observed := reasons.get()) is not None:
        observed.append(str(caught.value))
        print(f"预期拒绝 {match or exception.__name__} | 实收 {caught.value!r}")
