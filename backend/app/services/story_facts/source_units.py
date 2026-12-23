"""从章节原文建立定位单元。坐标直接切片原稿，间隔保留在相邻坐标之间。"""

import re
from hashlib import sha256

from app.services.story_facts.coverage import Span

_SENTENCE_END = re.compile(r"""(?:[。！？!?]+|\.(?=\s|$))[”’」』"']*""")


def source_units(source: str, *, split_after: int | None = None) -> dict[str, Span]:
    """按书写行定位，空白行仅作间隔。可为超过指定长度的行提供句级位置。

    编号含原稿摘要和绝对范围，拆分后未变的单元仍可引用。长句没有自然
    断点时保持完整。调用方可同时取得默认行范围，按坐标回到原段。
    """
    if split_after is not None and split_after < 1:
        raise ValueError('细分长度必须为正数')
    basis = sha256(source.encode()).hexdigest()
    units = {}
    for line in re.finditer(r'[^\r\n\u2028\u2029]+', source):
        start, end = line.span()
        if split_after is not None and end - start > split_after:
            for boundary in _SENTENCE_END.finditer(source, start, end):
                stop = boundary.end()
                units[f'{basis}:{start}:{stop}'] = (start, stop)
                start = stop
                while start < end and source[start].isspace():
                    start += 1
        if source[start:end].strip():
            units[f'{basis}:{start}:{end}'] = (start, end)
    return units
