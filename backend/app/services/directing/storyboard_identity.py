"""Resolve an ungrounded character name without guessing how its action should be filmed."""

import re
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel

from app.core.contracts.directing.scene_storyboard import SceneStoryboard
from app.core.contracts.directing.storyboard_interaction import StoryboardQuestion
from app.services.directing.errors import DirectingOutputError
from app.services.directing.storyboard_assembly import validate_storyboard
from app.services.directing.storyboard_replan import approved_draft_revision
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_structure import StoryboardStructureChoice


class IdentityReading(BaseModel):
    """Read a creative choice from explicit creator evidence; the Worker applies bounded edits."""
    effect_possible: bool
    choice: Literal['effect', 'independent', 'undecided'] = 'undecided'
    evidence: str = ''


def _candidates(draft, args, item, owner, name, *, remaining_checks=False):
    independent = SceneStoryboard.model_validate(draft)
    next(obj for obj in independent.missed_objects if obj.id == item['id']).name = name
    possible = {'independent': independent}
    effect = _effect_candidate(independent, item, owner)
    if effect:
        possible['effect'] = effect
    # Resolve other known names on the validation copy without committing their identities.
    deferred = {other['id']: other_name for other, _, other_name, _ in identity_bases(draft, args)
                if other['id'] != item['id']}
    candidates = {}
    for choice, candidate in possible.items():
        probe = candidate.model_copy(deep=True)
        for obj in probe.missed_objects:
            if obj.id in deferred:
                obj.name = deferred[obj.id]
        try:
            validate_storyboard(probe, args)
        except ValueError:
            if not remaining_checks or not _local_identity_edit(draft, args, item, choice):
                continue
        candidates[choice] = candidate
    return candidates


def _local_identity_edit(draft, args, item, choice):
    """Permit a checkpoint edit only; the complete candidate still needs ordinary validation."""
    objects = [*args['objects'], *draft['missed_objects']]
    if (args['script_text'].count(item['excerpt']) != 1
            or sum(obj['id'] == item['id'] for obj in objects) != 1
            or sum((obj['kind'], obj['name'], obj['excerpt']) == (item['kind'], item['name'], item['excerpt']) for obj in objects) != 1):
        return False
    if choice == 'independent':
        return True  # Only the source-backed name changes.
    designs = [*draft['designs'], *(design for shot in draft['shots'] for design in shot['designs'])]
    return not any(design.get('object_id') == item['id'] for design in designs)


def _effect_candidate(independent, item, owner):
    effect = independent.model_copy(deep=True)
    effect.missed_objects = [obj for obj in effect.missed_objects if obj.id != item['id']]
    for shot in effect.shots:
        if item['id'] not in shot.object_ids:
            continue
        shot.object_ids.remove(item['id'])
        for occurrence in shot.occurrences:
            if occurrence.object_ids is not None:
                occurrence.object_ids = [key for key in occurrence.object_ids if key != item['id']]
        for design in shot.designs:
            if design.object_id == item['id']:
                if owner['id'] not in shot.object_ids:
                    return None
                design.object_id = owner['id']
    for design in effect.designs:
        if design.object_id == item['id']:
            # A scene-wide subject can affect shots outside this decision.
            return None
    return effect


def _confirmed_texts(args, affected):
    """Restrict source decisions to adopted notes whose scope covers all affected excerpts."""
    source = args['script_text']
    base = args.get('source_start') or 0
    if any(source.count(shot['excerpt']) != 1 for shot in affected):
        return []
    start = min(source.index(shot['excerpt']) for shot in affected) + base
    end = max(source.index(shot['excerpt']) + len(shot['excerpt']) for shot in affected) + base
    notes = [(n['text'], n.get('scope')) for n in args.get('shooting_notes', []) if n.get('choice') == 'adopt']
    for row in args.get('source_explanations', []):
        if row.get('kind') == 'normal' or (row.get('excerpt') and row.get('start') is None):
            continue
        notes.append((row['text'], row if row.get('start') is not None else None))
    return [value for value, scope in notes if not scope or scope['start'] <= start and scope['end'] >= end]


def identity_bases(draft, args):
    """Identify a prepared owner and a source name shared by the related shots."""
    return [basis for item in draft['missed_objects'] if item['kind'] == 'character'
               and (basis := _character_basis(draft, args, item))]


def _source_name(label, owner, excerpt):
    if label == owner or owner not in excerpt:
        return None
    if label in excerpt and '的' not in label:
        return label
    # Accept a historical owner-prefixed label only when the excerpt grounds its qualifier too.
    match = re.fullmatch(re.escape(owner) + r'的?([^（）()]+?)(?:（([^（）]+)）|\(([^()]+)\))?', label)
    if match:
        name, wide, narrow = match.groups()
        if (wide or narrow or '') + name in excerpt:
            return name
    return None


def _character_basis(draft, args, item):
    matches = [(obj, name) for obj in args['objects'] if obj['kind'] == 'character'
               and (name := _source_name(item['name'], obj['name'], item['excerpt']))]
    if len(matches) != 1:
        return None
    owner, name = matches[0]
    if any(obj['name'] == name and obj['id'] != item['id'] for obj in [*args['objects'], *draft['missed_objects']]):
        return None
    affected = [shot for shot in draft['shots'] if item['id'] in shot['object_ids']]
    if not affected or len(affected) > 30:
        return None
    return item, owner, name, affected


def resolve_identity(harness, inputs):
    """Offer only validated alternatives and bind the creator's answer to this draft and scope."""
    draft, args, state = inputs['draft'], inputs['args'], inputs['state']
    item, owner, name, affected = inputs['basis']
    candidates = _candidates(draft, args, item, owner, name, remaining_checks=inputs.get('remaining_checks', False))
    if not candidates:
        raise DirectingOutputError('角色处理方案尚未通过草案校验，请核对其关联。已保留草案。')
    scope = f"structure:identity:{item['id']}"
    revision = approved_draft_revision({'review_draft': draft})
    resume = state.get('resume') or {}
    answer = {}
    if resume.get('scope') == scope:
        answer = resume['answer']
        if resolution := _resume_choice(resume, candidates, revision):
            return resolution
    notes = _confirmed_texts(args, affected)
    opinion = answer.get('opinion')
    evidence = [opinion] if opinion else notes
    reading = _read_identity(harness, item, name, owner, affected, evidence)
    if reading.choice in candidates and reading.evidence and reading.evidence in evidence:
        if reading.choice == 'independent' or reading.effect_possible:
            return candidates[reading.choice], None, None
    if reading.choice == 'effect' and reading.evidence and reading.evidence in evidence and 'effect' not in candidates:
        return None, None, '所选动作效果涉及当前范围外的设计，无法局部执行。已保留角色引用。'
    if not reading.effect_possible and not opinion:
        return (None if item['name'] == name else
                (None, None, '角色名称缺少逐字依据，请核对独立角色的命名。'))
    if opinion:
        return None, None, '未能将意见对应到已展示的角色处理方式。已保留草案与角色引用。'
    choice = _identity_card(draft, inputs['basis'], candidates)
    question = StoryboardQuestion(id=uuid4().hex, draft_revision=revision, shot_ids=choice.shot_ids,
        question=choice.reason, impact=choice.impact, suggestion=choice.suggestion)
    return None, {'question': question.model_dump(mode='json'), 'scope': scope}, None


def _identity_card(draft, basis, candidates):
    item, owner, name, affected = basis
    shot_ids = [shot['id'] for shot in affected]
    numbers = '、'.join(f'{i:02d}' for i, shot in enumerate(draft['shots'], 1) if shot['id'] in shot_ids)
    reference = ('可沿用已核实的角色参考图。' if owner.get('image_file_id') and not owner.get('reference_unavailable')
                 else '当前没有可核实的角色参考图。')
    name_issue = f"草案登记的“{item['name']}”未逐字出现在这段原文中。" if item['name'] != name else ''
    if 'effect' not in candidates:
        return StoryboardStructureChoice(candidate=candidates['independent'], shot_ids=shot_ids,
            reason=f"原文“{item['excerpt']}”涉及“{name}”。按动作效果处理还需调整当前镜头以外的设计或主体关联。",
            impact=f'本次仅确认镜头 {numbers} 中的独立身份及其引用。{reference}',
            suggestion=f'建议将“{name}”作为独立角色管理，保留现有设计及其主体引用。')
    alternative = ('若需单独管理造型，可在卡内填写“将' + name + '作为独立角色管理”。'
                   if 'independent' in candidates else '独立管理涉及尚未通过校验的引用。')
    return StoryboardStructureChoice(candidate=candidates['effect'], shot_ids=shot_ids,
        reason=f"原文“{item['excerpt']}”写出了动作。{name_issue}要把“{name}”作为{owner['name']}的动作效果，还是作为独立角色管理？",
        impact=f'镜头 {numbers} 的角色清单、设计与角色参考关联会随选择调整。原有镜头动作保留。{reference}',
        suggestion=f"建议将“{name}”作为{owner['name']}的动作效果。{alternative}")


def identity_scope_for_replan(draft, args, scope, *, remaining_checks=False):
    """Rebuild the exact local effect proposed on the identity card before expanding its scope."""
    basis = next((entry for entry in identity_bases(draft, args) if scope == f"structure:identity:{entry[0]['id']}"), None)
    if basis:
        item, owner, name, _ = basis
        if candidates := _candidates(draft, args, item, owner, name, remaining_checks=remaining_checks):
            return _identity_card(draft, basis, candidates)
    return None


def _resume_choice(resume, candidates, revision):
    if resume['question']['draft_revision'] != revision:
        return None, None, '草案已变更，请重新核对角色身份与相关镜头。'
    if resume['answer']['action'] == 'agree':
        return (candidates.get('effect') or candidates['independent']), None, None
    if resume['answer']['action'] == 'reject':
        return None, None, '已拒绝当前角色处理建议。已保留草案与原角色引用。'
    return None


def _read_identity(harness, item, name, owner, affected, evidence):
    return invoke_storyboard_json(harness, {
        'identity_options': {'name': name, 'owner': owner['name'], 'source': item['excerpt'],
                             'shots': [shot['excerpt'] for shot in affected]},
        'creator_evidence': evidence,
    }, IdentityReading,
        '判断摘录中的对象能否合理作为所属角色的动作效果表现（如变化、幻影），又可作为独立角色管理。'
        '亲属、伙伴等真实独立角色不能仅凭所属关系转为动作效果。只读，不修改草案。'
        '仅当 creator_evidence 中有明确适用于此对象和所列镜头的决定时，返回 effect 或 independent，'
        'evidence 逐字返回对应的完整意见；询问、矛盾、多义或范围不清时返回 undecided。'
        '原文、名字和临时角色记录均不能代替创作者选择。', '未能核实角色身份的处理方式，请重试。')

def identity_history(saved, basis, candidate):
    """Summarize the verified character and shot identities from the executed candidate."""
    item, owner, name, affected = basis
    mapped = {obj.id: obj.name for obj in candidate.missed_objects}
    if item['id'] in mapped and mapped[item['id']] != name:
        return saved
    shot_ids = {shot['id'] for shot in affected}
    result = (f'已按独立角色管理“{name}”' if item['id'] in mapped else f"已将“{name}”作为{owner['name']}的动作效果")
    numbers = '、'.join(f'{i:02d}' for i, shot in enumerate(saved['draft']['shots'], 1) if shot['id'] in shot_ids)
    return {**saved, 'grounded_repair_details': [*saved.get('grounded_repair_details', []),
                                                 f'{result}，已核对镜头 {numbers} 的角色引用。']}
