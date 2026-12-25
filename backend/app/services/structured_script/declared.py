"""只读拆分局部表格。规则只命名列和字面标记，取值及范围来自本稿。"""
import re
from dataclasses import replace
from typing import Literal, get_args

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.services.story_facts.coverage import Selection
from app.services.story_facts.source_units import source_units
from app.services.structured_script.locations import authorized_ranges, locate_script_sources
from app.services.structured_script.structure import ScriptRow, column_field, script_structure


Separator = Literal['~', '｜', '|', ';', '；', '\t', '¦', '·']


class TableRule(BaseModel):
    """不接收表达式、替换值、故事判断或外部资源。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int
    end: int
    title: str = Field(pattern=r'^(?:[^\w\s]|场头[：:])$')
    separator: Separator
    columns: dict[str, Literal['shot_number', 'speaker', 'dialogue', 'action', 'duration',
                               'movement', 'camera', 'screen_text', 'requirement', 'performance']]
    note: str = Field(pattern=r'^[^\w\s]$')
    indent: int = Field(ge=1, le=16)


def _check(rule, source, allowed):
    columns = set(rule.columns.values())
    if not any(a <= rule.start < rule.end <= b for a, b in authorized_ranges(source, allowed)):
        raise ValueError('outside_scope')
    if len({rule.title, rule.separator, rule.note}) < 3:
        raise ValueError('ambiguous_marker')
    if (len(columns) != len(rule.columns) or len(columns) < 2 or 'shot_number' not in columns
            or any(column_field(k) not in (None, v) for k, v in rule.columns.items())
            or any(not re.fullmatch(r'[\w ]{1,32}', label) for label in rule.columns)):
        raise ValueError('invalid_columns')
    lines = []
    for key, (a, b) in source_units(source).items():
        if a < rule.end and b > rule.start:
            if a < rule.start or b > rule.end:
                raise ValueError('partial_line')
            lines.append(Selection(key, source[a:b], 0))
    if not lines:
        raise ValueError('empty_scope')
    return lines


def _shot(item, columns, cells):
    if len(cells) != len(columns) or not all(cell.strip() for cell in cells):
        return {}, 'column_mismatch'
    fields = {}
    offset = 0
    for name, cell in zip(columns, cells):
        value = cell.strip()
        if name == 'duration' and not re.fullmatch(r'\d+(?:\.\d+)?\s*(?:秒|毫秒|分钟|s|ms|min)', value):
            return {}, 'invalid_value'
        if name == 'shot_number' and not re.fullmatch(r'[\w#-]*[0-9][^\W\d]*-?', value):
            return {}, 'invalid_value'
        fields[name] = Selection(item.unit, value, offset + cell.index(value))
        offset += len(cell) + 1
    return fields, None


def declared_rows(source, rule, *, allowed):
    """标题下的表头逐列命名，同级缩进附注只跟随最近一条成功的镜号行。"""
    rule = TableRule.model_validate(rule)
    lines = _check(rule, source, allowed)
    parsed = []
    scene = columns = None
    order = 0
    attached = False
    headers = {i for i, item in enumerate(lines)
               if len(cells := item.quote.split(rule.separator)) == len(rule.columns)
               and set(cells) == set(rule.columns)}
    for index, item in enumerate(lines):
        text = item.quote
        indent = len(text) - len(text.lstrip())
        fields = {}
        kind, issue = 'unknown', None
        cells = text.split(rule.separator)
        if text.startswith(rule.title) and len(cells) == 1 and text[len(rule.title):].strip():
            scene = columns = None
            if index + 1 in headers:
                scene = item.unit
                order += 1
                kind = 'scene'
                fields['heading'] = Selection(item.unit, text[len(rule.title):], len(rule.title))
            else:
                issue = 'missing_header'
        elif scene and index in headers:
            columns = [rule.columns[name] for name in cells]
            kind = 'table_header'
        elif text[indent:].startswith(rule.note):
            if attached and indent == rule.indent and text[indent+1:].strip() and len(cells) == 1:
                kind = 'requirement'
                fields[kind] = Selection(item.unit, text[indent+1:], indent+1)
            else:
                issue = 'orphan_note'
        elif columns and not indent:
            fields, issue = _shot(item, columns, cells)
            if not issue:
                kind = 'shot'
            elif len(set(cells).intersection(rule.columns)) >= 2:
                # 表头局部改列后，后续行即使列数吻合也不能套用旧的列义。
                columns = None
                issue = 'changed_header'
        else:
            issue = 'unrecognized'
        attached = kind in ('shot', 'requirement')
        parsed.append((fields, kind, scene, order if scene else None, indent, issue))
    evidence = [item for fields, *_ in parsed for item in fields.values()]
    located = iter(locate_script_sources(source, lines + evidence, allowed=[(rule.start, rule.end)]))
    origins = [next(located) for _ in lines]
    return [ScriptRow(line, {k: next(located) for k in fields}, *meta)
            for line, (fields, *meta) in zip(origins, parsed)]


def has_repeated_table(source, allowed, *, include_known=False):
    """仅在同一授权片段重复出现列分隔时提供局部规则工具。"""
    for left, right in authorized_ranges(source, allowed):
        lines = [line for line in source[left:right].splitlines() if line.strip()]
        seen = set()
        for index, line in enumerate(lines):
            for marker in get_args(Separator):
                count = line.count(marker)
                if not count:
                    continue
                if (marker, count) in seen:
                    return True
                if include_known and index and re.match(r'场头[：:].+', lines[index-1]) and marker in '|｜\t' and all(
                        map(column_field, line.split(marker))):
                    seen.add((marker, count))
                elif index and re.match(r'[^\w\s].+', lines[index-1]):
                    labels = line.split(marker)
                    if all(re.fullmatch(r'[\w ]{1,32}', label) for label in labels) and (
                            marker not in '|｜\t' or not all(map(column_field, labels))):
                        seen.add((marker, count))
    return False


def table_feedback(source, rule, *, allowed, review, repair=None):
    """工具反馈限制为本次核对的原文位置和值，不能提交正式判断。"""
    try:
        # 上游用空格屏蔽选区外字符，包括换行。按授权片段隔开，保留全章坐标。
        visible = ['\n'] * len(source)
        for start, end in authorized_ranges(source, allowed):
            visible[start:end] = source[start:end]
        text = ''.join(visible)
        if rule is None:
            if repair is not None:
                return dict(issue='invalid_rule')
            rows = script_structure(text, allowed=allowed)
        elif repair is None:
            rows = review.split(text, rule, allowed=allowed)
        else:
            rows = review.repair(text, repair, rule, allowed=allowed)
    except ValidationError as exc:
        return dict(issue='invalid_rule', locations=[e['loc'] for e in exc.errors()])
    except ValueError as exc:
        return dict(issue=str(exc))
    return dict(rows=[dict(span=row.line.span, kind=row.kind, issue=row.issue, scene=row.scene_order,
                           fields={key: dict(quote=value.evidence.quote, span=value.span)
                                   for key, value in row.fields.items()}) for row in rows])


class ReuseRule(BaseModel):
    """reuse 指向本次同章核过的样本起点。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    reuse: int
    start: int
    end: int


class TableReview:
    """一次单章核对独享，改稿后只沿用格式，重新核实所有位置和字段。"""

    def __init__(self):
        self._rules = {}
        self._reviews = {}

    def split(self, source, rule, *, allowed):
        """原始样本至少有一个可取值的镜头，后续片段必须重新匹配标题和表头。"""
        if isinstance(rule, ReuseRule) or isinstance(rule, dict) and 'reuse' in rule:
            scope = ReuseRule.model_validate(rule)
            template = self._rules.get(scope.reuse)
            if template is None:
                raise ValueError('no_verified_rule')
            rule = template.model_copy(update=dict(start=scope.start, end=scope.end))
        else:
            rule = TableRule.model_validate(rule)
        rows = declared_rows(source, rule, allowed=allowed)
        if any(row.kind == 'shot' for row in rows):
            self._rules[rule.start] = rule.model_copy(deep=True)
        self._reviews[rule.start] = (source, rows)
        return rows

    def repair(self, source, original, rule, *, allowed):
        """先限定在本稿未归属的连续整行内，再局部重拆。旧字段及其出处不重新提取。"""
        rule = TableRule.model_validate(rule)
        before, rows = self._reviews.get(original, (None, ()))
        scope = authorized_ranges(source, allowed)
        if before != source or not all(any(a <= row.line.span[0] and row.line.span[1] <= b
                                           for a, b in scope) for row in rows):
            raise ValueError('outside_scope')
        affected = [i for i, row in enumerate(rows)
                    if rule.start < row.line.span[1] and row.line.span[0] < rule.end]
        if (not affected or any(not rows[i].issue for i in affected)
                or rows[affected[0]].line.span[0] != rule.start or rows[affected[-1]].line.span[1] != rule.end):
            raise ValueError('outside_exception')
        patch = declared_rows(source, rule, allowed=allowed)
        merged = rows[:affected[0]] + patch + rows[affected[-1]+1:]
        orders = {}
        for index, row in enumerate(merged):
            if row.scene_id:
                order = orders.setdefault(row.scene_id, len(orders)+1)
                if row.scene_order != order:
                    merged[index] = replace(row, scene_order=order)
        self._reviews[original] = (source, merged)
        return merged
