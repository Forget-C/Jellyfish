"""Preserve the subject of lighting and movement when the card has no subject port."""

import re
from collections import Counter
from dataclasses import dataclass, field

from app.core.contracts.directing.scene_storyboard import SceneStoryboard
from app.services.directing.storyboard_scope import SUBJECT_PORTS
from app.services.generation_canvas.catalog import CARD_TITLES


SUBJECT_LABELS = {'direction.lighting': '照明对象', 'direction.movement': '运动对象'}


@dataclass
class SubjectRepair:
    candidate: SceneStoryboard
    details: list[str] = field(default_factory=list)
    blocker: str = ''
    choice: dict | None = None


def _labels(objects):
    labels = {}
    counts = Counter(item['name'] for item in objects)
    for item in objects:
        name = item['name']
        if counts[name] > 1:
            excerpt = item['excerpt']
            name = excerpt if name in excerpt else f'{name}（{excerpt}）'
        labels[item['id']] = name
    return labels


def _expresses_subject(text, label, role):
    """Accept explicit, affirmative target phrases; uncertain prose can retain a literal target annotation."""
    sentence = text.rstrip('。')
    if sentence == f'{role}：{label}':
        return True
    if role == '运动对象':
        return sentence in (f'镜头跟随{label}', f'镜头跟拍{label}', f'镜头追随{label}')
    source, verb, target = sentence.partition('照亮')
    source = source.removesuffix('仅').removesuffix('只')
    return (bool(verb) and (not source or re.fullmatch(r'[\w]{0,8}(光线|光|灯)', source) is not None)
            and target in (label, f'{label}的脸', f'{label}的脸部')
            and not any(word in sentence for word in ('不', '未', '若', '如果', '假如', '能否', '可能', '避免', '禁止', '无须', '勿', '别')))


def _neutral_setting(text):
    """Only recognize standalone technical settings that cannot designate a subject."""
    return bool(re.fullmatch(
        r'(?:(?:柔和|保持|使用|采用)*(?:侧光|逆光|顶光|暖光|冷光|金光|白光)(?:从[左右前后上下]方照入)?'
        r'|(?:使用|采用)?[红橙黄绿青蓝紫黑白金银暖冷]色|(?:固定机位|平稳推进|缓慢横移))[。.]?', text.strip()))


def _annotate(note, role, label):
    text = note.text.rstrip()
    return text + ('' if text.endswith(('。', '！', '？', '；', '.', '!', '?')) else '。') + f'{role}：{label}。'


def _subject_conflict(design, label, role):
    fields = [*design.fields.values(), *(phase.frame for phase in design.phases)]
    return any(note.text and not _neutral_setting(note.text) and not _expresses_subject(note.text, label, role)
               for note in fields)


def _preserve_subject(design, label, role):
    fields = [*design.fields.values(), *(phase.frame for phase in design.phases)]
    active = [note for note in fields if note.state in ('fact', 'proposal') and note.text.strip()]
    other = [note for note in active if not _expresses_subject(note.text, label, role)]
    if any(not _neutral_setting(note.text) for note in other):
        return False
    if len(other) < len(active):
        return True
    if len(fields) == 1 and len(active) == 1 and active[0].state == 'proposal':
        text = _annotate(active[0], role, label)
        if len(text) <= 4000:
            active[0].text = text
            return True
    return False


def repair_design_subjects(draft, args, selected=None):
    """Apply verifiable changes on a schema-checked copy; keep other independent findings for the Worker."""
    candidate = SceneStoryboard.model_validate(draft)
    result = SubjectRepair(candidate)
    labels = _labels([*args['objects'], *draft.get('missed_objects', [])])
    unique = {label for label, count in Counter(labels.values()).items() if count == 1}
    groups = [('全场', None, candidate.designs)]
    groups.extend((f'镜头 {number}', shot, shot.designs) for number, shot in enumerate(candidate.shots, 1))
    for location, shot, designs in groups:
        for design in designs:
            if not design.object_id or design.card_type in SUBJECT_PORTS:
                continue
            title = CARD_TITLES.get(design.card_type, '设计卡')
            role = SUBJECT_LABELS.get(design.card_type)
            if role:
                identity = f"design-subject:{shot.id if shot else 'scene'}:{design.id}"
                label = labels.get(design.object_id)
                if label not in unique:
                    label = None
                    options = {key: labels[key] for key in (shot.object_ids if shot else []) if key in labels
                               and labels[key] in unique}
                    if selected and selected[0] == identity and selected[1] in options:
                        label = options[selected[1]]
                    else:
                        result.choice = result.choice or _subject_choice(location, shot, title, design, role, options, identity)
                if label and _subject_conflict(design, label, role):
                    if selected != (identity, 'keep_text'):
                        result.choice = result.choice or _conflict_choice(location, shot, title, role, label, identity)
                        continue
                    result.details.append(f'{location}的「{title}」已按答复保留正文并移除对象关联。')
                    design.object_id = None
                    continue
                if label is None or not _preserve_subject(design, label, role):
                    if not result.choice and not result.blocker:
                        result.blocker = f'{location}的「{title}」无法无损保存{role}“{label or design.object_id}”。请核对设计依据，草案已保留。'
                    continue
                result.details.append(f'{location}的「{title}」已保留{role}“{label}”，移除无效主体关联。')
            else:
                result.details.append(f'已移除「{title}」不支持的主体关联（{location}），保留镜头参与对象和设计正文。')
            design.object_id = None
    return result


def _conflict_choice(location, shot, title, role, label, identity):
    return {'scope': identity, 'shot_ids': [shot.id] if shot else [],
            'options': {'keep_text': '沿用设计正文'},
            'question': f'{location}的{role}关联为“{label}”，与设计正文中的对象描述有冲突或尚无法核实。',
            'impact': f'影响{location}的「{title}」。按建议处理将移除对“{label}”的关联，保留正文和出场人物。',
            'suggestion': '沿用设计正文，移除这项对象关联。'}


def _subject_choice(location, shot, title, design, role, options, identity):
    """Offer a named participant only if its meaning can actually be written to this design."""
    options = {key: name for key, name in options.items()
               if _preserve_subject(design.model_copy(deep=True), name, role)}
    if not options:
        return None
    suggested = next(iter(options))
    return {'scope': identity, 'shot_ids': [shot.id], 'options': options,
            'question': f'{location}的「{title}」引用了未登记的主体，无法确定{role}。',
            'impact': f'影响{location}的「{title}」。本次只确定{role}，保留镜头动作、顺序和参与人物。',
            'suggestion': f'采用“{options[suggested]}”作为{role}，并在本项设计中明确记录。其他已出场对象可在卡内指定。'}


def apply_subject_answer(result, draft, args, resume, revision):
    """Accept only the selected subject from this card and this retained revision."""
    choice = result.choice
    if not choice or resume.get('scope') != choice['scope']:
        return result
    if resume['question']['draft_revision'] != revision:
        result.choice = None
        result.blocker = '草案依据已变更，请重新核对设计对象。'
        return result
    action = resume['answer']['action']
    if action == 'reject':
        result.choice = None
        result.blocker = '已拒绝选择该设计对象。请补充主体依据，已保留草案。'
        return result
    option = next(iter(choice['options']))
    if action == 'opinion':
        text = resume['answer']['opinion'].strip()
        matches = [key for key, label in choice['options'].items() if re.fullmatch(
            r'(?:请)?(?:把|将)?(?:照明对象|运动对象)?(?:改为|改成|选用|采用|选择|设为|指定为)?[“「]?'
            + re.escape(label) + r'[”」]?[。！]?', text)]
        if len(matches) != 1:
            choice['question'] += ' 请明确本卡中希望采用的处理方式。'
            return result
        option = matches[0]
    return repair_design_subjects(draft, args, (choice['scope'], option))
