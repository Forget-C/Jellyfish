"""Validate and execute creative changes explicitly accepted in a storyboard task."""

from collections import Counter
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.core.contracts.directing.scene_storyboard import (
    SceneStoryboard, StoryboardField, StoryboardRepairResult,
)
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_assembly import storyboard_design_inputs, validate_storyboard
from app.services.directing.storyboard_repair import SHOT_FIELDS
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_review_basis import evidence_digest
from app.services.directing.storyboard_scope import StoryboardDesignPlan, has_production_reference, source_span


def _model_suggestion(name, model_id):
    return f'将本次制作模型更换为 {name}（{model_id}），保留镜头设计并重新安排制作片段。'


async def matches_model_choice(db, model_id, capability, question):
    """核对原卡展示的型号和冻结能力。合并结构修正卡在换模说明前还有结构说明。"""
    from app.services.generation_canvas.model_options import get_canvas_model_option

    option = await get_canvas_model_option(db, model_id)
    return (option.category == 'video' and option.capability is not None
            and option.capability.model_dump(mode='json') == capability
            and question['suggestion'].endswith(_model_suggestion(option.name, model_id)))


class StoryboardChangeProposal(BaseModel):
    """The exact creative change shown to the user before it can be executed."""

    model_config = ConfigDict(extra='forbid')

    kind: Literal['split', 'merge', 'reorder', 'retime', 'change_model', 'change_reference', 'change_shooting']
    shot_ids: list[str] = Field(min_length=1, max_length=30)
    excerpts: list[str] = Field(default_factory=list, max_length=16)
    seconds: list[int] = Field(default_factory=list, max_length=16)

    model_id: str | None = None
    reference_ids: list[str] = Field(default_factory=list, max_length=20)
    direction: Annotated[str, Field(max_length=700)] = ''

    def effect(self):
        """Use effect identity rather than tool wording or argument ordering."""
        proposal = self.model_dump(mode='json')
        if self.kind != 'reorder':
            proposal['shot_ids'] = sorted(self.shot_ids)
        if self.reference_ids:
            proposal['reference_ids'] = sorted(set(self.reference_ids))
        if self.direction:
            proposal['direction'] = self.direction.strip()
        return proposal

    def describe(self, draft, args, *, models=None):
        """Return the concrete explanation after checking it against the frozen evidence."""
        selected = set(self.shot_ids)
        order = [shot['id'] for shot in draft]
        indices = [index for index, shot in enumerate(order) if shot in selected]
        if len(indices) != len(self.shot_ids) or indices != list(range(indices[0], indices[-1] + 1)):
            raise ValueError('请选择已核对、连续且不重复的镜头')
        shots = [draft[index] for index in indices]
        self._validate_fields(shots, args['script_text'])
        timing = '，新预计时长为 ' + '、'.join(map(str, self.seconds)) + ' 秒' if self.seconds else ''
        if self.kind in ('split', 'merge', 'reorder'):
            return self._describe_topology(args, shots, order, timing)
        if self.kind == 'retime':
            previous = '、'.join(str(shot['estimated_seconds'] or '待定') for shot in shots)
            return f'保持原镜头结构和参考，将预计时长从 {previous} 秒调整{timing}。'
        if self.kind == 'change_model':
            if selected != set(order) or not models or not (model := models.get(self.model_id)):
                raise ValueError('换模须明确覆盖整张画布，并选用已核实的其他可用视频模型')
            return _model_suggestion(model["name"], self.model_id)
        if self.kind == 'change_reference':
            references = {row['id']: row['name'] for row in args['objects'] if has_production_reference(row)
                          and any(row['id'] in shot['object_ids'] for shot in shots)}
            if not self.reference_ids or not set(self.reference_ids) <= references.keys():
                raise ValueError('请明确受影响镜头实际具有的对象参考')
            names = '、'.join(references[reference] for reference in self.reference_ids)
            return f'取消这组镜头采用的对象图像参考「{names}」，保留原文对象与画布参考卡，再规划可用参考方式。'
        if not self.direction.strip():
            raise ValueError('请填写可以核对的具体拍法调整')
        return f'保持镜头身份、顺序、原文、时长及参考，调整拍法为：{self.direction.strip()}'

    def _describe_topology(self, args, shots, order, timing):
        if self.kind == 'split':
            starts = '、'.join('「' + part[:22] + '」' for part in self.excerpts[1:])
            return f'在 {starts} 开始前切镜，原镜头拆为 {len(self.excerpts)} 个故事镜头{timing}。'
        if self.kind == 'merge':
            exclusions = args.get('excluded_production_references', {})
            if len({tuple(exclusions.get(shot['id'], ())) for shot in shots}) > 1:
                raise ValueError('这些镜头已确认不同参考要求，合镜前需要核对统一参考')
            return f'合并这 {len(shots)} 个故事镜头，保留所覆盖原文{timing}。'
        revised = ' → '.join(f'镜头 {order.index(shot_id) + 1}' for shot_id in self.shot_ids)
        return f'将这组镜头的呈现顺序改为 {revised}，保留原文及各镜设计。'

    def _validate_fields(self, shots, source):
        excerpts = self.excerpts
        if self.kind == 'split' and (len(shots) != 1 or len(excerpts) < 2 or
                ''.join(excerpts) != shots[0]['excerpt'] or any(not text.strip() for text in excerpts)):
            raise ValueError('拆镜须按顺序覆盖所选镜头的完整原文')
        if self.kind == 'merge':
            start = source_span(source, shots[0]['excerpt'])[0]
            end = source_span(source, shots[-1]['excerpt'])[1]
            if len(shots) < 2 or excerpts != [source[start:end]]:
                raise ValueError('合镜须采用所选相邻镜头的完整原文区间')
        if self.kind == 'reorder' and (len(shots) < 2 or self.shot_ids == [shot['id'] for shot in shots]):
            raise ValueError('请提供所选相邻镜头的新顺序')
        if self.kind not in ('split', 'merge') and excerpts:
            raise ValueError('当前变更方式不得替换原文范围')
        count = len(excerpts) if self.kind in ('split', 'merge') else len(shots) if self.kind == 'retime' else 0
        if (self.kind == 'retime' and not self.seconds or self.seconds and (
                len(self.seconds) != count or any(not 0 < seconds <= 600 for seconds in self.seconds))):
            raise ValueError('请提供本次变更所对应的合法预计时长')
        if (bool(self.model_id) != (self.kind == 'change_model')
                or self.reference_ids and self.kind != 'change_reference'
                or self.direction and self.kind != 'change_shooting'):
            raise ValueError('请只提交本次展示的变更内容')


def _shot_facts(value):
    """Keep explicit facts even when their shot or design container changes."""
    if isinstance(value, dict):
        if value.get('state') == 'fact':
            return Counter({(value.get('text'), value.get('excerpt')): 1})
        values = value.values()
    elif isinstance(value, list):
        values = value
    else:
        return Counter()
    counter = Counter()
    for item in values:
        counter.update(_shot_facts(item))
    return counter


def _adjust_shooting(harness, inputs, targets):
    """Write proposal text on the selected shots while retaining its scope and provenance."""
    draft = SceneStoryboard.model_validate(inputs['prior_draft'])
    shots = {shot.id: shot for shot in draft.shots if shot.id in targets}
    fields: dict[tuple[str | None, str | None, str], StoryboardField | None] = {
        (shot.id, None, key): getattr(shot, key) for shot in shots.values() for key in sorted(SHOT_FIELDS)}
    for piece in StoryboardDesignPlan(draft).pieces:
        if piece.owner in shots:
            fields.update({(piece.owner, piece.design.id, key): note for key, note in piece.notes.items()})
    allowed = {key: note for key, note in fields.items() if note is None or note.state == 'proposal'}
    inputs = {**inputs, 'editable_fields': [dict(zip(('shot_id', 'design_id', 'field_id'), key)) for key in allowed]}
    changes = invoke_storyboard_json(harness, inputs, StoryboardRepairResult,
        '仅在 editable_fields 所列镜头字段中落实 approved_change 的具体拍法。'
        '返回最少的 edits，每项 text 为该字段的完整新正文，已有动作及条件继续适用。'
        '若没有合适的既有设计，使用所选镜头的 beat 表达新拍法。原文、范围、时长与关联由程序保留。',
        '已确认的拍法调整格式无效，原草案已保留')
    assert isinstance(changes, StoryboardRepairResult)
    keys = [edit.key for edit in changes.edits]
    if len(keys) != len(set(keys)) or not set(keys) <= allowed.keys():
        raise DirectingOutputError('重新设计超出已确认的镜头或原文范围，已保留草案。')
    changed = False
    for edit in changes.edits:
        note = allowed[edit.key]
        if note is None:
            assert edit.shot_id is not None
            setattr(shots[edit.shot_id], edit.field_id, StoryboardField(state='proposal', text=edit.text))
        elif note.text != edit.text:
            note.text = edit.text
        else:
            continue
        changed = True
    if not changed:
        raise DirectingOutputError('已确认的拍法没有实际调整，原草案已保留。')
    return draft


def replan_storyboard(harness, args):
    """Regenerate an approved shot range while holding other design and evidence fixed."""
    prior = args['prior_draft']
    change = StoryboardChangeProposal.model_validate(args['approved_change'])
    from app.output_tracing import storyboard_replan
    with storyboard_replan(change):
        return _replan(harness, args, change, prior)


def _replan(harness, args, change, prior):
    targets = set(change.shot_ids)
    before = [shot for shot in prior['shots'] if shot['id'] in targets]
    previous_ids = [shot['id'] for shot in prior['shots']]
    index = previous_ids.index(before[0]['id'])
    # Pure production decisions deliberately pass the same story draft into the planner.
    if change.kind in ('change_model', 'change_reference'):
        return SceneStoryboard.model_validate(prior)
    inputs = {**storyboard_design_inputs(args), 'prior_draft': prior, 'approved_change': change.model_dump(mode='json')}
    if change.kind == 'change_shooting':
        result = _adjust_shooting(harness, inputs, targets)
    else:
        result = invoke_storyboard_json(harness, inputs, SceneStoryboard,
            f'{harness.design_instructions}\n只实现 approved_change 显示的原文范围、切镜、时长或具体拍法。'
            '保留该范围的原文事实、参与对象、适用条件和出现项。范围外镜头和全场共享依据照原样保留。'
            '仅拆镜、合镜采用新镜头身份。重排仅改输出顺序，镜头原样保留。只返回完整 JSON。',
            '确认后的分镜方案格式无效，原草案已保留')
    assert isinstance(result, SceneStoryboard)
    updated = result.model_dump(mode='json')
    count = len(change.excerpts) if change.excerpts else len(before)
    after = updated['shots'][index:index + count]
    if (any(prior[key] != updated[key] for key in ('missed_objects', 'conditions', 'designs'))
            or updated['shots'][:index] != prior['shots'][:index]
            or updated['shots'][index + count:] != prior['shots'][index + len(before):]):
        raise DirectingOutputError('重新设计超出已确认的镜头或原文范围，已保留草案。')
    _validate_replanned_shots(change, before, after, previous_ids)
    try:
        if change.excerpts:
            _remap_shared_designs(result, before, after, args['script_text'])
        validate_storyboard(result, args)
    except (ValidationError, ValueError) as error:
        raise DirectingOutputError('重新设计未通过原文与关联校验，已保留草案。') from error
    return result


def _remap_shared_designs(result, before, after, source):
    """Keep shared content and remap only scopes whose original coverage can be preserved."""
    original_spans = {shot['id']: source_span(source, shot['excerpt']) for shot in before}
    for design in result.designs:
        for note in design.fields.values():
            scope = note.scope
            if not scope or not set(scope.shot_ids) & original_spans.keys():
                continue
            selected = set(scope.shot_ids) & original_spans.keys()
            replacements = []
            for shot in after:
                start, end = source_span(source, shot['excerpt'])
                overlaps = {shot_id for shot_id, (left, right) in original_spans.items() if start < right and left < end}
                if not overlaps & selected:
                    continue
                if scope.occurrence_ids:
                    if not set(scope.occurrence_ids) & {item['id'] for item in shot['occurrences']}:
                        continue
                elif overlaps - selected:
                    raise DirectingOutputError('合镜会扩大既有设计的适用范围，已保留原草案。')
                replacements.append(shot['id'])
            if not replacements and not set(scope.shot_ids) - selected:
                raise DirectingOutputError('无法照原依据保留共享设计的范围，已保留草案。')
            scope.shot_ids = list(dict.fromkeys([*replacements, *(shot_id for shot_id in scope.shot_ids if shot_id not in selected)]))


def _validate_replanned_shots(change, before, after, previous_ids):
    if change.excerpts:
        matches = [shot['excerpt'] for shot in after] == change.excerpts and not any(
            shot['id'] in previous_ids for shot in after)
    elif change.kind == 'reorder':
        shots = {shot['id']: shot for shot in before}
        matches = after == [shots[shot_id] for shot_id in change.shot_ids]
    elif change.kind == 'retime':
        matches = [dict(shot, estimated_seconds=None, estimated_duration=None) for shot in after] == [
            dict(shot, estimated_seconds=None, estimated_duration=None) for shot in before]
    else:
        # A shooting adjustment may revise creative text within the selected shots, but cannot change their topology.
        matches = [(shot['id'], shot['excerpt']) for shot in after] == [(shot['id'], shot['excerpt']) for shot in before]
    if not matches:
        raise DirectingOutputError('重新设计超出已确认的镜头或原文范围，已保留草案。')
    if _shot_facts(before) - _shot_facts(after):
        raise DirectingOutputError('重新设计遗漏已确认的原文事实，已保留草案。')
    for key in ('object_ids', 'condition_ids'):
        if {item for shot in before for item in shot[key]} != {item for shot in after for item in shot[key]}:
            raise DirectingOutputError('重新设计改变了原有对象或条件，已保留草案。')
    before_modes = [shot.get('planned_frame_mode') for shot in before]
    after_modes = [shot.get('planned_frame_mode') for shot in after]
    if change.kind != 'reorder' and (set(before_modes) != set(after_modes) if change.excerpts else before_modes != after_modes):
        raise DirectingOutputError('重新设计改变了既有首尾帧要求，已保留草案。')
    if change.kind != 'reorder' and [item for shot in before for item in shot['occurrences']] != [
            item for shot in after for item in shot['occurrences']]:
        raise DirectingOutputError('重新设计改变了原有动作出现项，已保留草案。')
    after_seconds = [shot['estimated_seconds'] for shot in after]
    before_seconds = [shot['estimated_seconds'] for shot in before]
    if change.seconds:
        time_preserved = after_seconds == change.seconds
    elif change.excerpts and all(before_seconds):
        time_preserved = all(after_seconds) and sum(after_seconds) == sum(before_seconds)
    else:
        time_preserved = bool(change.excerpts) or before_seconds == after_seconds or change.kind == 'reorder'
    if not time_preserved:
        raise DirectingOutputError('重新设计改变了已确认的时长，已保留草案。')


def carry_approved_production_references(args, prior, draft, proposal):
    """Carry explicit reference exclusions to replacement shots within the same approved range."""
    if not args.get('excluded_production_references') or proposal['kind'] not in ('split', 'merge'):
        return args
    exclusions = dict(args['excluded_production_references'])
    prior_ids = {shot['id'] for shot in prior['shots']}
    inherited = sorted({ref for shot_id in proposal['shot_ids'] for ref in exclusions.pop(shot_id, ())})
    if inherited:
        exclusions.update({shot.id: inherited for shot in draft.shots if shot.id not in prior_ids})
    return {**args, 'excluded_production_references': exclusions}


def storyboard_run_args(task, checkpoint=None):
    """Read effective planning inputs without changing the original request receipt."""
    original = task.input_snapshot['run_args']
    result = task.result if checkpoint is None else checkpoint
    return {**original, **((result or {}).get('approved_production') or {})}


def approved_draft_revision(checkpoint):
    """Bind a decision to the draft and capability the user was shown."""
    return evidence_digest({key: checkpoint.get(key)
                            for key in ('review_draft', 'review_production', 'document', 'approved_production')})


def shared_scope_for_replan(task, checkpoint, draft_revision):
    """Resolve the same validated pre-assembly correction when showing and executing a combined proposal."""
    from app.services.directing.storyboard_identity import identity_scope_for_replan
    from app.services.directing.storyboard_structure import diagnose_retained_structure, shared_subject_scope_choice

    saved = checkpoint.get('storyboard_structure') or {}
    if not saved.get('draft') or approved_draft_revision({'review_draft': saved['draft']}) != draft_revision:
        return None
    args = storyboard_run_args(task, checkpoint)
    state = task.storyboard_interaction or {}
    scope = (state.get('resume') or {}).get('scope') or state.get('pending_scope') or ''
    if scope.startswith('structure:identity:'):
        return identity_scope_for_replan(saved['draft'], args, scope, remaining_checks=saved.get('remaining_checks', False))
    return shared_subject_scope_choice(diagnose_retained_structure(saved, args), args)


def approved_production_args(current, resume):
    """Apply selection from the server-recorded card, after agreement only."""
    proposal = StoryboardChangeProposal.model_validate(resume['proposal'])
    if proposal.kind == 'change_model':
        return {**current, 'production_model_id': proposal.model_id, 'production_capability': resume['capability']}
    if proposal.kind == 'reorder':
        return {**current, 'allow_shot_reorder': True}
    if proposal.kind == 'change_reference':
        excluded = dict(current.get('excluded_production_references', {}))
        for shot_id in proposal.shot_ids:
            excluded[shot_id] = sorted(set(excluded.get(shot_id, ())) | set(proposal.reference_ids))
        return {**current, 'excluded_production_references': excluded}
    return current
