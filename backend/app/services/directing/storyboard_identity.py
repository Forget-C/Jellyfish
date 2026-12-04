"""Resolve an ungrounded character name without guessing how its action should be filmed."""

from typing import Literal
from uuid import uuid4

from pydantic import BaseModel

from app.core.contracts.directing.scene_storyboard import SceneStoryboard
from app.core.contracts.directing.storyboard_interaction import StoryboardQuestion
from app.services.directing.storyboard_assembly import validate_storyboard
from app.services.directing.storyboard_replan import approved_draft_revision
from app.services.directing.storyboard_review import invoke_storyboard_json
from app.services.directing.storyboard_structure import StoryboardStructureChoice


class IdentityReading(BaseModel):
    """Read a creative choice from explicit creator evidence; the Worker applies bounded edits."""
    effect_possible: bool
    choice: Literal['effect', 'independent', 'undecided'] = 'undecided'
    evidence: str = ''


def _candidates(draft, args, item, owner, name):
    independent = SceneStoryboard.model_validate(draft)
    next(obj for obj in independent.missed_objects if obj.id == item['id']).name = name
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
    try:
        for candidate in (independent, effect):
            validate_storyboard(candidate, args)
    except ValueError:
        return None
    return {'independent': independent, 'effect': effect}


def _confirmed_texts(args, affected):
    """Restrict source decisions to adopted notes whose scope covers all affected excerpts."""
    source = args['script_text']
    base = args.get('source_start') or 0
    start = min(source.index(shot['excerpt']) for shot in affected) + base
    end = max(source.index(shot['excerpt']) + len(shot['excerpt']) for shot in affected) + base
    notes = [(n['text'], n.get('scope')) for n in args.get('shooting_notes', []) if n.get('choice') == 'adopt']
    for row in args.get('source_explanations', []):
        if row.get('kind') == 'normal' or (row.get('excerpt') and row.get('start') is None):
            continue
        notes.append((row['text'], row if row.get('start') is not None else None))
    return [value for value, scope in notes if not scope or scope['start'] <= start and scope['end'] >= end]


def identity_basis(draft, args):
    """Identify a prepared owner and a source name shared by the related shots."""
    matches = [basis for item in draft['missed_objects'] if item['kind'] == 'character'
               and (basis := _character_basis(draft, args, item))]
    return matches[0] if len(matches) == 1 else None


def _character_basis(draft, args, item):
    prefix, separator, name = item['name'].partition('的')
    if not separator:
        name = item['name']
    owners = [obj for obj in args['objects'] if obj['kind'] == 'character' and obj['name'] in item['excerpt']
              and obj['name'] != name and (not separator or obj['name'] == prefix)]
    if not name or name not in item['excerpt'] or len(owners) != 1:
        return None
    if any(obj['name'] == name and obj['id'] != item['id'] for obj in [*args['objects'], *draft['missed_objects']]):
        return None
    affected = [shot for shot in draft['shots'] if item['id'] in shot['object_ids']]
    if not affected or len(affected) > 30:
        return None
    return item, owners[0], name, affected


def resolve_identity(harness, inputs):
    """Offer only validated alternatives and bind the creator's answer to this draft and scope."""
    draft, args, state = inputs['draft'], inputs['args'], inputs['state']
    item, owner, name, affected = inputs['basis']
    candidates = _candidates(draft, args, item, owner, name)
    if not candidates:
        return None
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
    if not reading.effect_possible:
        return None
    if opinion:
        return None, None, '未能将意见对应到已展示的角色处理方式。已保留草案与角色引用。'
    choice = _identity_card(draft, inputs['basis'], candidates['effect'])
    question = StoryboardQuestion(id=uuid4().hex, draft_revision=revision, shot_ids=choice.shot_ids,
        question=choice.reason, impact=choice.impact, suggestion=choice.suggestion)
    return None, {'question': question.model_dump(mode='json'), 'scope': scope}, None


def _identity_card(draft, basis, candidate):
    item, owner, name, affected = basis
    shot_ids = [shot['id'] for shot in affected]
    numbers = '、'.join(f'{i:02d}' for i, shot in enumerate(draft['shots'], 1) if shot['id'] in shot_ids)
    reference = ('可沿用已核实的角色参考图。' if owner.get('image_file_id') and not owner.get('reference_unavailable')
                 else '当前没有可核实的角色参考图。')
    name_issue = f"草案登记的“{item['name']}”未逐字出现在这段原文中。" if item['name'] != name else ''
    return StoryboardStructureChoice(candidate=candidate, shot_ids=shot_ids,
        reason=f"原文“{item['excerpt']}”写出了动作。{name_issue}要把“{name}”作为{owner['name']}的动作效果，还是作为独立角色管理？",
        impact=f'镜头 {numbers} 的角色清单、设计与角色参考关联会随选择调整。原有镜头动作保留。{reference}',
        suggestion=f"建议将“{name}”作为{owner['name']}的动作效果。若需单独管理造型，可在卡内填写“将{name}作为独立角色管理”。")


def identity_scope_for_replan(draft, args, scope):
    """Rebuild the exact local effect proposed on the identity card before expanding its scope."""
    basis = identity_basis(draft, args)
    if basis and scope == f"structure:identity:{basis[0]['id']}":
        item, owner, name, _ = basis
        if candidates := _candidates(draft, args, item, owner, name):
            return _identity_card(draft, basis, candidates['effect'])
    return None


def _resume_choice(resume, candidates, revision):
    if resume['question']['draft_revision'] != revision:
        return None, None, '草案已变更，请重新核对角色身份与相关镜头。'
    if resume['answer']['action'] == 'agree':
        return candidates['effect'], None, None
    if resume['answer']['action'] == 'reject':
        return None, None, '已拒绝按动作效果处理。已保留草案与原角色引用。'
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

def identity_history(saved, args, candidate):
    """Summarize the verified character and shot identities from the executed candidate."""
    if not (basis := identity_basis(saved['draft'], args)):
        return saved
    item, owner, name, affected = basis
    mapped = {obj.id: obj.name for obj in candidate.missed_objects}
    if item['id'] in mapped and mapped[item['id']] != name:
        return saved
    result = (f'已按独立角色管理“{name}”' if item['id'] in mapped else f"已将“{name}”作为{owner['name']}的动作效果")
    numbers = '、'.join(f'{i:02d}' for i, shot in enumerate(saved['draft']['shots'], 1) if shot in affected)
    return {**saved, 'grounded_repair_details': [*saved.get('grounded_repair_details', []),
                                                 f'{result}，已核对镜头 {numbers} 的角色引用。']}
