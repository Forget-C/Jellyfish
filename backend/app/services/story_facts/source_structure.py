"""从场镜标题提取原稿安排，每项证据只在所在行内有效。"""

import re
from dataclasses import dataclass

from app.services.story_facts.coverage import Selection, Span
from app.services.story_facts.source_units import source_units


@dataclass(frozen=True)
class SourceHeading:
    """整行保留建议、约束和引用上下文，字段可独立回指。"""

    line: Selection
    marker: Selection | None
    camera: Selection | None
    duration: Selection | None


_NUMBER = r'(?:\d+[A-Za-z]?|[零一二三四五六七八九十百]+)'
_MARKER = re.compile(
    rf'\s*[|｜]?\s*((?:场次?|镜头?)\s*{_NUMBER}|第\s*{_NUMBER}\s*[场镜])'
    r'(?=$|[\s|｜：:…?？])'
)
_UNCLEAR = re.compile(r'\s*[|｜]?\s*(?:[场镜](?:头|次)?|第\s*\d+[场镜])\s*(?:$|[?？…|｜])')
_NOTE = re.compile(r'(?:场记|统计|跨集说明|上集|下集|对白|共计|同上集|已拍)')
_CAMERA = re.compile(
    r'(?:建议|必须|要求|可选|禁止)?\s*(?:大?特写|[远全中近]景|固定|推镜|拉镜|摇镜|跟拍|俯拍|仰拍|长镜头)'
)
_DURATION = re.compile(r'(?:估算时长|时长)?[：:]?\s*(?:约|预计|不超过|至少)?\s*\d+(?:\.\d+)?(?:秒|s)')


def _heading(unit: str, line: str) -> SourceHeading | None:
    """不完整的标题仅交付整行待核对，不据此推断字段。"""
    whole = Selection(unit, line)
    match = _MARKER.match(line)
    if not match:
        if re.match(r'\s*[|｜]?\s*(?:镜头?|场次?)\s*[|｜]\s*(?:拍法|景别|时长|内容|画面)', line):
            return None
        return SourceHeading(whole, None, None, None) if _UNCLEAR.match(line) else None
    tail = line[match.end():].strip(' \t|｜:：')
    if _NOTE.match(tail):
        return None
    if tail.startswith(('?', '？', '…')) or (not tail and line.rstrip().endswith(('｜', '|', ':', '：'))):
        return SourceHeading(whole, None, None, None)
    camera = duration = None
    for cell in re.finditer(r'[^|｜\t]+', line[match.end():]):
        value = cell.group().strip(' ：:')
        offset = match.end() + cell.start() + cell.group().index(value)
        if not camera and _CAMERA.fullmatch(value):
            camera = Selection(unit, value, offset)
        if not duration and _DURATION.fullmatch(value):
            duration = Selection(unit, value, offset)
    return SourceHeading(whole, Selection(unit, match[1], match.start(1)), camera, duration)


def source_structure(source: str, *, excluded: list[Span] | None = None) -> list[SourceHeading]:
    """按位置读取场镜行。手工排除与标题相交时跳过整行，不拼接残余文字。"""
    rows = []
    for unit, (start, end) in source_units(source).items():
        if any(max(start, left) < min(end, right) for left, right in excluded or ()):
            continue
        heading = _heading(unit, source[start:end])
        if heading:
            rows.append(heading)
    return rows
