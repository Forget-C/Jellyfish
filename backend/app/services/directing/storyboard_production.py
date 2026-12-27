"""Plan storyboard production against the frozen common canvas capability."""

import re
from collections import Counter

from app.core.contracts.directing.scene_storyboard import (
    StoryboardOrganization, StoryboardOrganizedShot, StoryboardProductionConflict, StoryboardProductionSegment,
)
from app.schemas.generation_canvas import CanvasModelCapability
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_scope import StoryboardDesignPlan, has_production_reference
from app.services.generation_canvas.capabilities import (
    canvas_video_ratios, video_mode_reference_issues, video_planning_seconds,
)


_TIMED_CUT = re.compile(
    r'(?:到|至|接点在|切点在)\s*第?\s*(?P<end>\d+|[零一二两三四五六七八九十百]+)\s*秒'
    r'|第\s*(?P<cue>\d+|[零一二两三四五六七八九十百]+)\s*秒[^。！？；\n]*(?:停下|停住|站定|结束|接点|切点)'
)
# 第 N 秒是动作接点，独立秒数则保守地视为创作者指定的时长。
_DURATION = re.compile(r'(?<![第0-9零一二两三四五六七八九十百])[0-9零一二两三四五六七八九十百]+\s*(?:秒|s(?:ec(?:ond)?s?)?(?![a-z]))', re.IGNORECASE)
_SENTENCE_END = re.compile(r'[。！？；.!?;\n]')
_BOUNDARY_STATE_FIELDS = {'start_state', 'end_state', 'cut_reason'}
_BOUNDARY_ISSUE = '自然接点缺少一致的起止状态或由原文支持的切分理由。'


def _specified_duration(notes, number):
    """Only a clear single-shot qualifier narrows a timing constraint to one shot."""
    for note in notes:
        for sentence in _SENTENCE_END.split(note['text']):
            if not _DURATION.search(sentence):
                continue
            target = re.match(r'\s*(?:第\s*(\d+)\s*镜|镜头\s*(\d+))(?=\s*[:：]|严格|时长|固定|保持)', sentence)
            if not target or number == int(target[1] or target[2]):
                return True
    return False


def explicit_cut_points(excerpt: str) -> dict[int, int]:
    """Read absolute timing cues attached to observable action boundaries in the source."""
    points = {}
    for cue in _TIMED_CUT.finditer(excerpt):
        value = cue['end'] or cue['cue']
        if value.isdecimal():
            seconds = int(value)
        else:
            digits = dict(zip('零一二三四五六七八九两', (*range(10), 2), strict=True))
            seconds = 0
            digit = 0
            for character in value:
                if character in ('十', '百'):
                    seconds += (digit or 1) * (10 if character == '十' else 100)
                    digit = 0
                else:
                    digit = digits[character]
            seconds += digit
        end = _SENTENCE_END.search(excerpt, cue.end())
        offset = len(excerpt[:end.end()].rstrip()) if end else len(excerpt)
        if 0 < seconds <= 600 and excerpt[offset:].strip():
            points[offset] = seconds
    return points


def plan_storyboard_production(harness, args):
    """Reuse a validated story draft and retain concrete capability conflicts beside it."""
    draft = args['draft']
    capability = CanvasModelCapability.model_validate(args['production_capability'])
    planner = StoryboardProductionPlanner(capability, draft, args['objects'],
                                          args.get('excluded_production_references', {}), args.get('shooting_notes', []))
    return planner.plan(harness, draft, f'{harness.design_instructions}\n{harness.video_instructions}')


class StoryboardProductionPlanner:
    """Choose modes from real available references and validate every proposed output."""

    def __init__(self, capability, draft, objects, excluded, notes):
        self.notes = notes
        self.capability = capability
        self.references = {row['id'] for row in objects if has_production_reference(row)}
        self.design = StoryboardDesignPlan(draft)
        self.excluded = excluded

    @classmethod
    def supports_original_shots(cls, capability, draft, args):
        """A guaranteed alternative must accommodate every shot without guessing new cuts."""
        planner = cls(capability, draft, args['objects'], args.get('excluded_production_references', {}), [])
        for number, shot in enumerate(draft.shots, 1):
            units = planner._input(shot, number)['units']
            if len(units) != 1 or not any(shot.estimated_seconds in option['seconds'] for option in units[0]['options']):
                return False
        return True

    def plan(self, harness, draft, guidance):
        """Arrange only shots whose estimate or independent occurrences require it."""
        arranged, pending = {}, []
        for number, shot in enumerate(draft.shots, 1):
            item = self._input(shot, number)
            unit = item['units'][0]
            direct = next((choice for choice in unit['options'] if shot.estimated_seconds in choice['seconds']), None)
            if len(item['units']) == 1 and direct:
                arranged[shot.id] = [StoryboardProductionSegment(id=unit['id'], excerpt=shot.excerpt,
                    seconds=shot.estimated_seconds, ratio=direct['ratios'][0], mode=direct['mode'], resolution=direct['resolution'])]
            elif not shot.estimated_seconds:
                self._retain(draft, item, '镜头预计时长待定，无法验证生产参数。')
            elif not all(unit['options'] for unit in item['units']):
                self._retain(draft, item, '当前模型缺少保留已有参考所需的有效模式、画幅或时长。')
            else:
                pending.append(item)
        if pending:
            arranged.update(self._organize(harness, draft, pending, guidance))
        if arranged:
            draft.attach_production(StoryboardOrganization(shots=[
                StoryboardOrganizedShot(id=shot.id, segments=arranged[shot.id])
                for shot in draft.shots if shot.id in arranged]))
        return draft

    def _input(self, shot, number):
        units = []
        occurrences = shot.occurrences or [None]
        for index, occurrence in enumerate(occurrences):
            objects = occurrence.object_ids if occurrence and occurrence.object_ids is not None else shot.object_ids
            conditions = set(shot.condition_ids) | set(occurrence.condition_ids if occurrence else ())
            carried = {piece.design.object_id for piece in self.design.pieces if piece.carries_subject
                       and piece.design.adoption == 'model'
                       and piece.scope.applies(shot.id, 'video', conditions, occurrence.id if occurrence else None)}
            references = self.references.intersection((*objects, *carried))
            reference_count = len(references.difference(self.excluded.get(shot.id, ())))
            mode = shot.planned_frame_mode or ('subject_reference' if reference_count else 'text_to_video')
            frame_count = {'first_frame': 1, 'first_last_frames': 2}.get(mode, 0)
            # The common canvas cannot combine required subjects with frame input.
            available = [] if frame_count and reference_count else self._options(mode, frame_count or reference_count)
            if index and not reference_count and not shot.planned_frame_mode:
                available += self._options('first_frame', 1)
            units.append({'id': occurrence.id if occurrence else shot.id,
                          'excerpt': occurrence.excerpt if occurrence else shot.excerpt,
                          'reference_count': reference_count, 'required_mode': mode, 'options': available})
        design = shot.model_dump(mode='json', include={'estimated_duration', 'beat', 'visible_result'}, exclude_none=True)
        design['applicable_designs'] = [
            {'type': piece.design.topic, 'object_id': piece.design.object_id,
             'fields': {key: note.model_dump(mode='json') for key, note in piece.notes.items()}}
            for piece in self.design.pieces if shot.id in piece.scope.shots and piece.scope.phase in ('all', 'video')
        ]
        fixed = _DURATION.search(shot.excerpt) is not None or _specified_duration(self.notes, number)
        return {'id': shot.id, 'excerpt': shot.excerpt, 'estimated_seconds': shot.estimated_seconds,
                'fixed_duration': fixed,
                'design': design, 'units': units, 'fixed_occurrences': bool(shot.occurrences),
                'explicit_cut_points': explicit_cut_points(shot.excerpt),
                'continuation_options': (self._options('first_frame', 1)
                                         if not shot.occurrences and not units[0]['reference_count'] and not shot.planned_frame_mode else [])}

    def _options(self, mode, count):
        capability = self.capability
        rule = capability.video_modes.get(mode)
        ports = {'first_frame': {'first_frame'}, 'first_last_frames': {'first_frame', 'last_frame'}}.get(mode, set())
        if not rule or not ports <= set(capability.input_ports) or video_mode_reference_issues(capability, mode, ['image'] * count):
            return []
        if mode == 'subject_reference' and (
            'subject_image' not in capability.input_ports or capability.max_subjects is not None and count > capability.max_subjects
            or 0 in (capability.max_images_per_subject, capability.max_media_per_subject)
        ):
            return []
        ratios = sorted(canvas_video_ratios(capability, mode), key=lambda ratio: (ratio != '16:9', ratio))
        if not ratios:
            return []
        default = capability.video_default_outputs.get(mode)
        resolutions = sorted(rule.duration_by_resolution, key=lambda value: (not default or value != default.resolution, value))
        options = []
        for resolution in resolutions or [default.resolution if default else None]:
            allowed = video_planning_seconds(capability, rule, resolution)
            if allowed:
                options.append({'mode': mode, 'resolution': resolution, 'ratios': ratios, 'seconds': allowed})
        return options

    def _organize(self, harness, draft, pending, guidance):
        inputs = {'organization_inputs': pending, 'production_capability': self.capability.model_dump(mode='json')}
        try:
            proposed = invoke_storyboard_json(harness, inputs, StoryboardOrganization,
                f'{guidance}\n在给定可执行选项内组织制作分段。每段选定 mode、resolution、ratio、seconds。'
                '优先保留总时长。只有 fixed_duration 为 false 且 estimated_duration 是 proposal 且完整动作、对白或停顿确需延长时，'
                '才可延长估时并用 extension_reason 说明具体依据。禁止压缩表演、改变拍法或为了凑秒数延长。'
                '保留原文全覆盖；有固定出现项则逐项保留 id 和摘录，没有时按确有证据的自然动作接点分段。'
                '每对相邻片段写出前段 end_state、后段同一 start_state 及有原文依据的 cut_reason。'
                '两边的状态逐字段使用同一描述。sound 只写跨接点仍持续的声音，已结束或将在下一段发生的音效写在各段动作中。'
                'explicit_cut_points 给出原文中的切分字符位置与绝对秒数，使用这些接点时保持实际秒数。'
                '其他有依据的自然接点与已知接点的文本顺序和时序须一致。'
                'continuation_options 仅可用于后一段，first_frame 表示前段成果的首帧承接计划。'
                '原表达无法保留时不要编造动作、参考或参数。只返回 JSON。', '生产分段响应未通过结构校验')
        except DirectingOutputError as error:
            for item in pending:
                self._retain(draft, item, str(error))
            return {}
        if [shot.id for shot in proposed.shots] != [item['id'] for item in pending]:
            for item in pending:
                self._retain(draft, item, '分段方案改变了原镜头身份或顺序。')
            return {}
        accepted = {}
        for shot, item in zip(proposed.shots, pending):
            if item['fixed_occurrences'] and len({s.id for s in shot.segments}) == len(shot.segments):
                units = item['units']
                ids = {unit['id'] for unit in units}
                excerpts = Counter(unit['excerpt'] for unit in units)
                for segment, unit in zip(shot.segments, units):
                    label = segment.id if segment.id in ids else segment.id.removeprefix(shot.id + '.')
                    # A unique exact excerpt at the frozen position also resolves a model-invented label.
                    if segment.excerpt == unit['excerpt'] and (
                            label == unit['id'] or label not in ids and excerpts[segment.excerpt] == 1):
                        segment.id = unit['id']
            seconds = sum(segment.seconds or 0 for segment in shot.segments)
            estimate = item['design'].get('estimated_duration', {})
            extend = (item['estimated_seconds'] < seconds <= 600 and shot.extension_reason
                      and not item['fixed_duration'] and estimate.get('state') == 'proposal')
            target = dict(item, estimated_seconds=seconds) if extend else item
            reason = self._invalid(shot.segments, target)
            if reason == _BOUNDARY_ISSUE:
                shot = self._repair_boundaries(harness, shot, item)
                reason = self._invalid(shot.segments, target)
            if reason:
                self._retain(draft, item, reason, shot.segments)
                if (item['estimated_seconds'] < seconds <= 600 and shot.extension_reason
                        and estimate.get('state') == 'proposal'
                        and not self._invalid(shot.segments, dict(item, estimated_seconds=seconds))):
                    draft.production_conflicts[-1].retime_seconds = seconds
            else:
                if extend:
                    original = next(row for row in draft.shots if row.id == shot.id)
                    original.estimated_seconds = seconds
                    original.estimated_duration.text = f'{seconds} 秒'
                    original.estimated_duration.reason = shot.extension_reason
                accepted[shot.id] = shot.segments
        return accepted

    @staticmethod
    def _repair_boundaries(harness, shot, item):
        """Resolve shared state without changing the accepted segment layout or parameters."""
        try:
            corrected = invoke_storyboard_json(harness, {'boundary_feedback': {
                'issue': _BOUNDARY_ISSUE, 'source': item['excerpt'], 'design': item['design'],
                'proposal': {'shots': [shot.model_dump(mode='json')]},
            }}, StoryboardOrganization,
                '只修复同一个故事镜头内制作片段的 start_state、end_state、cut_reason。'
                '保持每段原文摘录、身份、顺序、时长、画幅、分辨率和模式。'
                '逐对核对前段 end_state 和后段 start_state；用原文决定同一接点状态，并在两处逐字段写相同描述。'
                '后段开头发生的动作和声音属于该段，已结束或尚未发生的声音不写入接点状态。'
                'cut_reason 说明接点对应的实际原文动作。不得拆分故事镜头、改写原文或增补剧情。仅返回 JSON。',
                '制作片段接点修正无效')
        except DirectingOutputError:
            return shot
        if len(corrected.shots) == 1:
            [candidate] = corrected.shots
            frozen = {'segments': {'__all__': _BOUNDARY_STATE_FIELDS}}
            if candidate.model_dump(exclude=frozen) == shot.model_dump(exclude=frozen):
                return candidate
        return shot

    @staticmethod
    def _invalid(segments, item):
        units = item['units']
        if len(segments) < 2 or len({segment.id for segment in segments}) != len(segments):
            return '分段必须保留多个可定位且身份唯一的制作片段。'
        if item['fixed_occurrences'] and [(segment.id, segment.excerpt) for segment in segments] != [
            (unit['id'], unit['excerpt']) for unit in units
        ]:
            return '分段不能改变既定出现项、动作覆盖或顺序。'
        if any(segment.seconds is None for segment in segments) or sum(s.seconds for s in segments) != item['estimated_seconds']:
            return '分段未保留镜头预计总时长。'
        cursor, previous, elapsed = 0, None, 0
        state_issue = None
        for index, segment in enumerate(segments):
            before = len(item['excerpt'][:cursor].rstrip())
            start = item['excerpt'].find(segment.excerpt, cursor)
            if start < 0 or item['excerpt'][cursor:start].strip():
                cursor = -1
                break
            cursor = start + len(segment.excerpt)
            if index and (reason := StoryboardProductionPlanner._invalid_boundary(segment, previous, item, before, start, elapsed)):
                if reason != _BOUNDARY_ISSUE:
                    return reason
                state_issue = reason
            options = units[index]['options'] if item['fixed_occurrences'] else [
                *units[0]['options'], *(item['continuation_options'] if index else [])]
            if not any((segment.mode, segment.resolution) == (choice['mode'], choice['resolution'])
                       and segment.ratio in choice['ratios'] and segment.seconds in choice['seconds'] for choice in options):
                return f'片段 {segment.id} 的 {segment.mode}、{segment.resolution}、{segment.seconds} 秒或参考组合超出当前有效选项。'
            previous = segment
            elapsed += segment.seconds
        return '分段没有按原序覆盖整段动作。' if cursor < 0 or item['excerpt'][cursor:].strip() else state_issue

    @staticmethod
    def _invalid_boundary(segment, previous, item, offset, next_start, elapsed):
        """Keep timed anchors exact, and admit other natural boundaries in their order."""
        points = item['explicit_cut_points']
        if any((offset == point and elapsed != seconds) or (offset < point and elapsed >= seconds)
               or (offset > point and elapsed <= seconds) for point, seconds in points.items()):
            expected = '、'.join(f'{second} 秒' for second in dict.fromkeys(points.values()))
            return f'原文标注的自然接点为第 {expected}，当前方案的第 {elapsed} 秒与接点不符。'
        if points and offset not in points and not _SENTENCE_END.search(item['excerpt'][offset - 1:next_start]):
            return f'第 {elapsed} 秒的切分位于同一动作或语句内部，需要明确的原文接点。'
        if not segment.cut_reason or segment.start_state is None or segment.start_state != previous.end_state:
            return _BOUNDARY_ISSUE
        return None

    def _retain(self, draft, item, reason, attempted=()):
        options = [*(choice for unit in item['units'] for choice in unit['options']), *item['continuation_options']]
        choices = {(choice['mode'], choice['resolution']): choice for choice in options}
        readable = '、'.join(f"{mode} {resolution or ''}（{' / '.join(map(str, choice['seconds']))} 秒）"
                            for (mode, resolution), choice in choices.items())
        draft.production_conflicts.append(StoryboardProductionConflict(shot_id=item['id'],
            model_id=self.capability.model_id, estimated_seconds=item['estimated_seconds'],
            requirements=f'{reason} 可用配置为 {readable}。' if readable else reason,
            modes=list(dict.fromkeys([*(unit['required_mode'] for unit in item['units']),
                                      *(choice['mode'] for choice in options)])),
            available_options=list(choices.values()), attempted_segments=list(attempted)))
