"""只读交接。输入限使用方获准的章节回读与其实际采用的原始快照。"""
from copy import deepcopy
from dataclasses import dataclass, field

from .reference_use import ReferenceUse, reference_use
from .role_changes import assignment_options


@dataclass
class Handoff:
    """缺口只阻止本次请求，不撤销已核验的独立部分。"""
    gaps: list[str] = field(default_factory=list)
    identities: list[dict] = field(default_factory=list)
    references: list[ReferenceUse] = field(default_factory=list)
    roles: list[dict] = field(default_factory=list)
    classifications: list[dict] = field(default_factory=list)
    mentions: list[dict] = field(default_factory=list)
    changed: bool = False
    can_confirm: bool = False


def chapter_handoff(chapter, operation, *, adopted=None, **needs):
    """调用方逐处给出必要所指与用途，全文身份不能以局部或未完成清单替代。"""
    if operation in ('提前建章', '普通保存', '查看历史', '创建章节画布', '独立试拍', '按原依据恢复'):
        return Handoff()
    if operation in ('专业拍摄设计', '自动分镜', '纯文字分镜'):
        if not adopted or not adopted.get('raw_text') or not chapter.get('id') or adopted.get('id') != chapter['id']:
            return Handoff(gaps=['需本章已采用剧本及其实际依据'])
        result = _script(adopted, **needs)
        result.changed = (chapter['raw_text'] != adopted['raw_text'] or result != _script(chapter, **needs))
        if not result.gaps and not all(item['confirmed'] for item in result.identities):
            result.can_confirm = True
            result.gaps.append('请按剧本采用时的依据补确认身份')
        return result
    if operation != '生成剧本':
        raise ValueError('未知操作')
    return _script(chapter, **needs)


def _script(chapter, references=(), classifications=(), mentions=()):
    result = Handoff()
    state = chapter.get('understanding') or {}
    reading = state.get('identity_reading') or {}
    options = assignment_options(state, chapter['raw_text'])
    result.identities = [{k: v for k, v in row.items() if k != 'fields'}
                         for row in options if row['kind'] == 'identity']
    empty = reading.get('empty') or []
    complete_empty = empty and all(reference_use(chapter, row, '独立原句').status == '可用' for row in empty)
    expected = len(state.get('identities', [])) + len(reading.get('identities', []))
    if not reading.get('complete') or (not expected and not complete_empty) or len(result.identities) != expected:
        result.gaps.append('需核对全文身份与出处')
    _passages(chapter, result, classifications, mentions)
    for source, need in references:
        use = reference_use(chapter, source, need)
        result.references.append(use)
        if use.status != '可用':
            result.gaps.append(use.reason)
        elif use.role_id:
            roles = [item for item in options if item['kind'] == 'role'
                     and item['owner'] in use.targets and item['role_id'] == use.role_id]
            if len(roles) == 1:
                result.roles.extend(roles)
            else:
                result.gaps.append('需核对角色依据')
    return deepcopy(result)


def _passages(chapter, result, classifications, mentions):
    state = chapter.get('understanding') or {}

    def located(row):
        return reference_use(chapter, row, '独立原句').status == '可用'

    for key in classifications:
        rows = [row for row in state.get('classifications', []) if row['id'] == key and located(row)]
        if len(rows) != 1 or rows[0].get('question'):
            result.gaps.append(f'请核对分类与出处 {key}')
            continue
        allowed = ('start', 'end', 'excerpt', 'id', 'category', 'scope', 'marker', 'keep', 'exclude')
        result.classifications.append({k: rows[0][k] for k in allowed if k in rows[0]})
    for source in mentions:
        rows = [row for row in state.get('source_mentions', []) if located(row)
                and all(row[key] == source[key] for key in ('start', 'end', 'excerpt'))]
        if len(rows) == 1 and located(source):
            result.mentions.append({k: rows[0][k] for k in ('start', 'end', 'excerpt', 'kind')})
        else:
            result.gaps.append(f"请核对提及 {source['excerpt']}")


def affected_consumers(previous, current, direct_uses):
    """按给定的直接引用比较，方案或画布仅通过剧本间接使用时不列入。"""
    if not previous.get('id') or previous['id'] != current.get('id'):
        raise ValueError('需同章直接引用')

    def material(chapter, identities=(), **needs):
        result = _script(chapter, **needs)
        owners = set(identities)
        for use in result.references:
            owners.update(use.targets)
        people = [item for item in result.identities if item['owner'] in owners]
        return people, result.references, result.roles, result.classifications, result.mentions

    return [name for name, needs in direct_uses.items() if material(previous, **needs) != material(current, **needs)]
