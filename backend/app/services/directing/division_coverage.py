"""场次和说明在同一版原文上的覆盖规则。"""

import re

from app.services.directing.task_budget import BudgetExceeded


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
    spans = ([], [])
    for entries, ranges in zip((result.scenes, result.source_notes), spans, strict=True):
        cursor = 0
        for entry in entries:
            excerpt = ''.join(entry.excerpt.split())
            start = text.find(excerpt, cursor)
            if start < 0:
                raise ValueError("划场摘录不是按顺序出现的原文，请重新分析或手动划场")
            cursor = start + len(excerpt)
            entry.excerpt = raw[positions[start]:positions[cursor - 1] + 1]
            ranges.append((positions[start], positions[cursor - 1] + 1))
    return spans


def _gaps(raw, spans):
    """仅将未被场次、说明或整行结构覆盖的正文送回核实。"""
    end = 0
    gaps = []
    for left, right in sorted([*spans[0], *spans[1], *(m.span() for m in STRUCTURE_LINE.finditer(raw)),
                               (len(raw), len(raw))]):
        if left > end and (text := raw[end:left]).strip():
            gaps.append((left - len(text.lstrip()), end + len(text.rstrip())))
        end = max(right, end)
    return gaps


def _insert(result, patch, scene_index, note_index):
    """两份结果各自从 1 编号。插入前将承接、说明出处和适用场次换算到合并后的序号。"""
    def remap(number, index, size, local):
        if local:
            return number + index
        return number + size if number > index else number

    for part, local in ((result, False), (patch, True)):

        for scene in part.scenes:
            if scene.predecessor_number:
                scene.predecessor_number = remap(scene.predecessor_number, scene_index, len(patch.scenes), local)
        for item in part.shooting_notes:
            item.source_numbers = [remap(n, note_index, len(patch.source_notes), local) for n in item.source_numbers]
            if item.scene_numbers != 'chapter':
                item.scene_numbers = [remap(n, scene_index, len(patch.scenes), local) for n in item.scene_numbers]
    result.scenes[scene_index:scene_index] = patch.scenes
    result.source_notes[note_index:note_index] = patch.source_notes
    result.shooting_notes.extend(patch.shooting_notes)


def checked_division(args, result, analyze):
    """优先补单个遗漏片段；无法定位或局部结果不完整时至多重查一次整章。"""
    raw = args['script_text']
    try:
        spans = restore_division_excerpts(args, result)
    except ValueError:
        return analyze(dict(args, instruction=args['instruction'] + '上次摘录重复或无效，重新核对全章顺序与覆盖。'))
    gaps = _gaps(raw, spans)
    if not gaps:
        return result
    if len(gaps) == 1:
        start, end = gaps[0]
        local = dict(args, script_text=raw[start:end], source_start=start,
                     instruction=args['instruction'] + '仅补充这段遗漏原文。局部序号从 1 开始，不扩大全章适用范围。',
                     source_explanations=[item for item in args['source_explanations']
                                          if item.get('start') is None or item['start'] < end and start < item['end']])
        try:
            patch = analyze(local)
            if not _gaps(local['script_text'], restore_division_excerpts(local, patch)):
                _insert(result, patch, *(sum(right <= start for _, right in ranges) for ranges in spans))
                return result
        except BudgetExceeded:
            raise
        except ValueError:
            pass
    retry = dict(args, instruction=args['instruction'] + '核对遗漏片段和相邻边界，保留已有正确场次和说明。',
                 missing_ranges=gaps, prior_division=result.model_dump())
    try:
        revised = analyze(retry)
        ranges = restore_division_excerpts(args, revised)
        if not _gaps(raw, ranges):
            # 仅接受围绕缺口的边界调整，不能把远处已正确的场次拆掉或合并。
            for previous, current in zip(spans, ranges, strict=True):
                for start, end in set(previous) - set(current):
                    if not any((end <= left and not raw[end:left].strip()) or
                               (right <= start and not raw[right:start].strip()) for left, right in gaps):
                        return result
            return revised
    except BudgetExceeded:
        raise
    except ValueError:
        pass
    return result
