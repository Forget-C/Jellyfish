"""剧本建议的章内绑定与授权。"""
import re
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.services.directing.errors import DirectingOutputError


def validate_guidance(chapter, update):
    """既有失效建议留待核对。新绑定必须能在同一保存稿内定位。"""
    text = update.get('raw_text', chapter.raw_text)
    scenes = (update.get('structured_script') or chapter.structured_script or {}).get('scenes', [])
    targets = {'scene': {s['id'] for s in scenes}, 'item': {i['id'] for s in scenes for i in s['items']}}
    existing = chapter.script_guidance or []
    rows = [dict(item) for item in update.get('script_guidance', existing) or []]
    for row in rows:
        if row['scope'] == 'selection':
            _bind_selection(row, existing, chapter.raw_text, text)
        elif row not in existing and row['scope'] in targets and row['target'] not in targets[row['scope']]:
            raise HTTPException(422, '请重新指定剧本建议范围')
    update['script_guidance'] = rows or None


def _bind_selection(row, existing, previous, text):
    """仅移动两稿均唯一的原选段。暂停后即使文字恢复也要主动重选。"""
    excerpt = row['excerpt']
    start = row.get('start')
    if any(item.get('excerpt') == excerpt and item.get('start') == start for item in existing):
        if previous != text and start is not None:
            found = text.find(excerpt)
            unique = previous.find(excerpt) == previous.rfind(excerpt) == start
            row['start'] = found if unique and found >= 0 and text.rfind(excerpt) == found else None
        return
    if start is None or not text.startswith(excerpt, start):
        raise HTTPException(422, '请重新指定剧本建议范围')


def _ranges(chapter, row):
    if row['scope'] == 'selection':
        start, excerpt = row.get('start'), row['excerpt']
        return [[start, start + len(excerpt)]] if start is not None and chapter.raw_text.startswith(excerpt, start) else []
    script = chapter.structured_script or {}
    if script.get('source_text') != chapter.raw_text:
        return []
    targets = {row['target']}
    if row['scope'] == 'scene':
        for scene in script['scenes']:
            if scene['id'] in targets:
                targets.update(item['id'] for item in scene['items'])
    links = (script.get('conversion') or {}).get('links', [])
    return [[link['start'], link['end']] for link in links if link['target'] in targets]


def authorized_guidance(chapter, span):
    """任务受理时按正式映射取范围，人工新增且没有出处的项不能外推到原文。"""
    start, end = span
    for row in chapter.script_guidance or []:
        if row['scope'] == 'chapter':
            yield dict(scope='chapter', text=row['text'])
            continue
        spans = [pair for pair in _ranges(chapter, row) if start <= pair[0] < pair[1] <= end]
        if spans:
            yield dict(scope=row['scope'], text=row['text'], spans=spans)


def conversion_guidance(inputs):
    """长场再次按批次过滤，技术重试直接沿用任务输入。"""
    start, end = inputs.authorized[0]
    for row in inputs.script_guidance:
        if row['scope'] == 'chapter':
            yield row
        else:
            spans = [pair for pair in row['spans'] if start <= pair[0] < pair[1] <= end]
            if spans:
                yield dict(row, spans=spans)
    if inputs.suggestion.strip():
        yield dict(scope='once', text=inputs.suggestion)


class GuidanceDecision(BaseModel, extra='forbid', strict=True):
    """只指向同次请求的建议，不让提供方添加表达或重新指定正文。"""
    suggestion: int = Field(ge=1)
    against: int | None = Field(default=None, ge=1)
    kind: Literal['局部例外', '建议冲突', '剧情变更', '揭示限制', '保留原话', '专业设计', '影视化表达']


def decisions_for(part, line, guidance):
    """只允许就本段有交集的建议报告冲突，局部例外不得覆盖其他约束。"""
    start, end = line.span

    def resolve(index):
        if index > len(guidance):
            raise DirectingOutputError('请核对建议编号')
        row = guidance[index - 1]
        if not any(a < end and start < b for a, b in row.get('spans', [line.span])):
            raise DirectingOutputError('建议超出适用范围')
        return row

    for decision in part.decisions:
        row = resolve(decision.suggestion)
        other = resolve(decision.against) if decision.against else None
        if (decision.kind in ('局部例外', '建议冲突')) != bool(other) or other is row:
            raise DirectingOutputError('请核对双方建议依据')
        if decision.kind == '局部例外' and (not row.get('spans') or other['scope'] != 'chapter'):
            raise DirectingOutputError('仅局部表达可作为全章建议的例外')
        if decision.kind == '揭示限制' and not part.restriction:
            raise DirectingOutputError('请保留原文的揭示限制')
        record = dict(kind=decision.kind, start=start, end=end, excerpt=part.excerpt)
        if other:
            record['against'] = other['text']
        yield row, record


def requested_replacement(text):
    """只判断建议中明确引用的替换双方，其他语义由转换环节核对。"""
    return re.fullmatch(r'\s*(?:把|将)?[「“]([^」”]+)[」”]\s*(?:改成|改为|换成)[「“]([^」”]+)[」”][。！]?\s*', text)


def guidance_record(inputs, links, rows):
    """即使原稿结构无需模型，明确要求替换原话或动作也保留原值并给出出处。"""
    for row in conversion_guidance(inputs):
        decisions = [record for item in rows for source, record in item.decisions
                     if source['scope'] == row['scope'] and source['text'] == row['text']
                     and all(span in row.get('spans', []) for span in source.get('spans', []))]
        change = requested_replacement(row['text'])
        if change and change[1] != change[2]:
            for link in links:
                if link['field'] not in ('action', 'dialogue', 'sound', 'screen_text') or change[1] not in link['excerpt']:
                    continue
                start = link['start'] + link['excerpt'].index(change[1])
                end = start + len(change[1])
                if any(a <= start < end <= b for a, b in row.get('spans', inputs.authorized)):
                    if not any(d['start'] <= start < d['end'] and d['kind'] == '剧情变更' for d in decisions):
                        decisions.append(dict(kind='剧情变更', start=start, end=end, excerpt=change[1]))
                    break
        yield dict(row, decisions=decisions) if decisions else row
