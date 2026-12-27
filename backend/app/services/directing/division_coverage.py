"""场次和说明在同一版原文上的覆盖规则。"""

import re

from app.services.directing.errors import AnalysisBasisChanged, DirectingOutputError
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


def _restore_order(raw, result):
    """同文按出现次序配对，重排时同步换算引用。无法匹配的摘录不能冒充有效场次。"""
    text = ''.join(raw.split())
    mappings = []
    for entries in (result.scenes, result.source_notes):
        offsets = {}
        located = []
        for number, entry in enumerate(entries, 1):
            excerpt = ''.join(entry.excerpt.split())
            start = text.find(excerpt, offsets.get(excerpt, 0))
            if start < 0:
                continue
            offsets[excerpt] = start + len(excerpt)
            located.append((start, number, entry))
        located.sort()
        entries[:] = [entry for _, _, entry in located]
        mappings.append({number: index for index, (_, number, _) in enumerate(located, 1)})
    _remap_references(result, mappings[0], mappings[1])


def _remap_references(result, scenes, notes):
    """失去出处的引用保持无效，不能误指重排后的同号条目。"""
    for scene in result.scenes:
        if scene.predecessor_number:
            scene.predecessor_number = scenes.get(scene.predecessor_number, 0)
    for item in result.shooting_notes:
        item.source_numbers = [notes.get(n, 0) for n in item.source_numbers]
        if item.scene_numbers != 'chapter':
            item.scene_numbers = [scenes.get(n, 0) for n in item.scene_numbers]


def checked_division(args, result, analyze):
    """两个划分入口只将缺口交回模型，按原章复核合并后的场次与说明。"""
    raw = args['script_text']
    try:
        spans = restore_division_excerpts(args, result)
    except ValueError:
        _restore_order(raw, result)
        try:
            spans = restore_division_excerpts(args, result) if result.scenes or result.source_notes else ([], [])
        except ValueError as error:
            raise DirectingOutputError(f'划分摘录重叠，无法核实 [0,{len(raw)})，请核对原文顺序') from error
    # 仅整行标题和分隔才是版式，同文出现在正文中的片段照常保留。
    layout = [match.span() for match in STRUCTURE_LINE.finditer(raw)]
    retained = [i for i, (start, end) in enumerate(spans[0])
                if not any(a <= start and end <= b for a, b in layout)]
    if len(retained) != len(result.scenes):
        result.scenes = [result.scenes[i] for i in retained]
        spans[0][:] = [spans[0][i] for i in retained]
        _remap_references(result, {i + 1: j for j, i in enumerate(retained, 1)},
                          {i: i for i in range(1, len(result.source_notes) + 1)})
    gaps = _gaps(raw, spans)
    # 同次核验发现的多个缺口分别送出，只有处理新诊断时才开启下一轮。
    diagnosed = set()
    while gaps:
        start, end = gaps[0]
        local = dict(script_text=raw[start:end], source_start=start, division_baseline={},
                     instruction=args['instruction'] + '仅补充这段遗漏原文。局部序号从 1 开始，不扩大全章适用范围。',
                     source_explanations=[item for item in args['source_explanations']
                                          if item.get('start') is None or item['start'] < end and start < item['end']])
        if args.get('storyboard_division'):
            local['storyboard_division'] = True
        kept = sorted([*spans[0], *spans[1]])
        ranges_text = '、'.join(f'[{a},{b})' for a, b in kept) or '无'
        diagnosis = f'划分未覆盖 [{start},{end})，可保留范围 {ranges_text}'
        try:
            new_round = (start, end) not in diagnosed
            if new_round:
                diagnosed.update(gaps)
            patch = analyze(local, new_round)
        except BudgetExceeded as error:
            raise BudgetExceeded(f'{error}。{diagnosis}', error.scope, error.resource) from error
        except AnalysisBasisChanged:
            raise
        except DirectingOutputError as error:
            raise DirectingOutputError(f'{error}。{diagnosis}', error.diagnostics) from error
        except ValueError as error:
            raise DirectingOutputError(f'修正摘录无法定位，{diagnosis}') from error
        if args.get('storyboard_division'):
            for issue in patch.attachment_issues:
                if issue not in result.attachment_issues:
                    result.attachment_issues.append(issue)
        _insert(result, patch, *(sum(right <= start for _, right in ranges) for ranges in spans))
        spans = restore_division_excerpts(args, result)
        updated = _gaps(raw, spans)
        if sum(b - a for a, b in updated) >= sum(b - a for a, b in gaps):
            raise DirectingOutputError(f'修正无进展，{diagnosis}')
        gaps = updated
    return result
