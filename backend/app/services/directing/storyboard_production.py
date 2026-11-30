"""Plan storyboard production against the frozen common canvas capability."""

from app.core.contracts.directing.scene_storyboard import (
    StoryboardOrganization, StoryboardOrganizedShot, StoryboardProductionConflict, StoryboardProductionSegment,
)
from app.schemas.generation_canvas import CanvasModelCapability, VideoModelCard
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_scope import StoryboardDesignPlan
from app.services.generation_canvas.capabilities import (
    canvas_video_ratios, parameter_diagnostics, video_mode_reference_issues,
)


def plan_storyboard_production(harness, args):
    """Reuse a validated story draft and retain concrete capability conflicts beside it."""
    draft = args['draft']
    capability = CanvasModelCapability.model_validate(args['production_capability'])
    planner = StoryboardProductionPlanner(capability, draft, args['objects'],
                                          args.get('excluded_production_references', {}))
    return planner.plan(harness, draft, f'{harness.design_instructions}\n{harness.video_instructions}')


class StoryboardProductionPlanner:
    """Choose modes from real available references and validate every proposed output."""

    def __init__(self, capability, draft, objects, excluded):
        self.capability = capability
        self.references = {row['id'] for row in objects if row.get('image_file_id')}
        self.design = StoryboardDesignPlan(draft)
        self.excluded = excluded

    def plan(self, harness, draft, guidance):
        """Arrange only shots whose estimate or independent occurrences require it."""
        arranged, pending = {}, []
        for shot in draft.shots:
            item = self._input(shot)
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

    def _input(self, shot):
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
            mode = 'subject_reference' if reference_count else 'text_to_video'
            available = self._options(mode, reference_count)
            if index and not reference_count:
                available += self._options('first_frame', 1)
            units.append({'id': occurrence.id if occurrence else shot.id,
                          'excerpt': occurrence.excerpt if occurrence else shot.excerpt,
                          'reference_count': reference_count, 'required_mode': mode, 'options': available})
        design = shot.model_dump(mode='json', include={'estimated_duration', 'beat', 'visible_result'}, exclude_none=True)
        design['applicable_designs'] = [
            {'type': piece.design.card_type, 'object_id': piece.design.object_id,
             'fields': {key: note.model_dump(mode='json') for key, note in piece.notes.items()}}
            for piece in self.design.pieces if shot.id in piece.scope.shots and piece.scope.phase in ('all', 'video')
        ]
        return {'id': shot.id, 'excerpt': shot.excerpt, 'estimated_seconds': shot.estimated_seconds,
                'design': design, 'units': units, 'fixed_occurrences': bool(shot.occurrences),
                'continuation_options': (self._options('first_frame', 1)
                                         if not shot.occurrences and not units[0]['reference_count'] else [])}

    def _options(self, mode, count):
        capability = self.capability
        rule = capability.video_modes.get(mode)
        if not rule or video_mode_reference_issues(capability, mode, ['image'] * count):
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
        if not resolutions:
            if capability.min_seconds is None or capability.max_seconds is None:
                return []
            resolutions = [default.resolution if default else None]
        options = []
        for resolution in resolutions:
            card = VideoModelCard(id='production', config={'ratio': ratios[0], 'resolution': resolution})
            allowed = []
            for seconds in range(1, min(600, capability.max_seconds or 600) + 1):
                card.config.seconds = seconds
                if not parameter_diagnostics(card, capability, video_mode=mode):
                    allowed.append(seconds)
            if allowed:
                options.append({'mode': mode, 'resolution': resolution, 'ratios': ratios, 'seconds': allowed})
        return options

    def _organize(self, harness, draft, pending, guidance):
        inputs = {'organization_inputs': pending, 'production_capability': self.capability.model_dump(mode='json')}
        try:
            proposed = invoke_storyboard_json(harness, inputs, StoryboardOrganization,
                f'{guidance}\n在给定可执行选项内组织制作分段。每段选定 mode、resolution、ratio、seconds。'
                '保留总时长和原文全覆盖；有固定出现项则逐项保留 id 和摘录，没有时按确有证据的自然动作接点分段。'
                '每对相邻片段写出前段 end_state、后段同一 start_state 及有原文依据的 cut_reason。'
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
            reason = self._invalid(shot.segments, item)
            if reason:
                self._retain(draft, item, reason, shot.segments)
            else:
                accepted[shot.id] = shot.segments
        return accepted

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
        cursor, previous = 0, None
        for index, segment in enumerate(segments):
            start = item['excerpt'].find(segment.excerpt, cursor)
            if start < 0 or item['excerpt'][cursor:start].strip():
                cursor = -1
                break
            cursor = start + len(segment.excerpt)
            if index and (not segment.cut_reason or segment.start_state is None or segment.start_state != previous.end_state):
                return '自然接点缺少一致的起止状态或由原文支持的切分理由。'
            options = units[index]['options'] if item['fixed_occurrences'] else [
                *units[0]['options'], *(item['continuation_options'] if index else [])]
            if not any((segment.mode, segment.resolution) == (choice['mode'], choice['resolution'])
                       and segment.ratio in choice['ratios'] and segment.seconds in choice['seconds'] for choice in options):
                return f'片段 {segment.id} 的 {segment.mode}、{segment.resolution}、{segment.seconds} 秒或参考组合超出当前有效选项。'
            previous = segment
        return '分段没有按原序覆盖整段动作。' if cursor < 0 or item['excerpt'][cursor:].strip() else None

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
