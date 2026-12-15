"""场次和说明在同一版原文上的覆盖规则。"""

import re


STRUCTURE_LINE = re.compile(
    r'^[^\S\n]*(?:#{1,6}[ \t]*)?(?:第[零〇一二三四五六七八九十百千万两\d]+[章节集回]|正文[:：]?|[-—=_*─·]{3,})[^\S\n]*$',
    re.MULTILINE)


def restore_division_excerpts(args, result):
    """以非空白字符定位排版有偏差的摘录，返回原文切片。说明与场次各自有序且可相交。"""
    raw = args["script_text"]
    if not result.scenes and ('division_baseline' not in args or (
            not result.source_notes and STRUCTURE_LINE.sub('', raw).strip())):
        raise ValueError('请返回有效的场次或说明')
    positions = [i for i, char in enumerate(raw) if not char.isspace()]
    text = ''.join(raw.split())
    for entries in (result.scenes, result.source_notes):
        cursor = 0
        for entry in entries:
            excerpt = ''.join(entry.excerpt.split())
            start = text.find(excerpt, cursor)
            if start < 0:
                raise ValueError("划场摘录不是按顺序出现的原文，请重新分析或手动划场")
            cursor = start + len(excerpt)
            entry.excerpt = raw[positions[start]:positions[cursor - 1] + 1]
