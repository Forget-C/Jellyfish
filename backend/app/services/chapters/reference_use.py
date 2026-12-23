"""从已获准的章节快照，逐处核对给定用途的指代前提。"""
from dataclasses import dataclass
from typing import Literal, get_args

from .reference_support import disputed_reference, retain_support

Need = Literal['独立原句', '影响未明', '身份', '唯一主体', '归属', '持有', '特征', '具体阶段', '完整成员', '保留留白']


@dataclass(frozen=True)
class ReferenceUse:
    """未决时只返回所缺依据和出处，候选仍在章节原注解中查阅。"""
    status: Literal['可用', '依赖未决', '未处理']
    source: dict
    reason: str = ''
    targets: tuple[str, ...] = ()
    role_id: str | None = None
    evidence: tuple[dict, ...] = ()
    concealed: bool = False
    excluded: tuple[str, ...] = ()
    origin: str = ""
    uncertainty: str = ""


def reference_use(chapter: dict, source: dict, need: Need) -> ReferenceUse:
    """调用方给定依赖和精确原句。可用仅表示所指满足需要，不能据此断言拥有关系。"""
    source = {key: source[key] for key in ('start', 'end', 'excerpt', 'needs_review') if key in source}
    text = chapter['raw_text']
    data = chapter.get('understanding') or {}

    def valid(item):
        return (not item.get('needs_review') and 0 <= item['start'] < item['end'] <= len(text)
                and text[item['start']:item['end']] == item['excerpt'])

    def matches(item):
        return all(item[k] == source[k] for k in ('start', 'end', 'excerpt'))

    if need not in get_args(Need):
        raise ValueError('未知取材需要')
    if not valid(source):
        return ReferenceUse('依赖未决', source, '请重新定位原句')
    if need == '独立原句':
        return ReferenceUse('可用', source)

    people = chapter.get('source_identities') or []
    manual = [dict({'targets': [owner['id']], 'certainty': '已确定', 'origin': '人工决定'}, **row)
              for owner in people for row in owner.get('references', [])
              if matches(row) and row.get('origin', '人工决定') == '人工决定']
    rows = manual or [dict(row) for row in data.get('references', []) if matches(row)]
    if not rows:
        return ReferenceUse('未处理', source, '尚无此处指代注解')
    row = rows[0]
    questions = [item for item in data.get('source_mentions', []) if item.get('question')]
    disputed = disputed_reference(row, questions)
    supported = not disputed and len(rows) == 1 and valid(row) and retain_support(row, lambda e: not valid(e))
    if supported and not manual and row['certainty'] == '已确定':
        supported = any(not e.get('purpose') and not matches(e) for e in row.get('evidence', []))
    if not supported:
        reason = '请核对此处反证与人工决定' if disputed else '请核对此处注解和依据'
        return ReferenceUse('依赖未决', source, reason)

    if row['certainty'] != '已确定':
        return _uncertain(source, need, row, bool(manual))
    roster = {p['id']: p for p in (data.get('identity_reading') or {}).get('identities', [])}
    roster.update({p['id']: p for p in people})
    return _check_targets(source, need, row, roster, data.get('story_roles', {}), valid)


def _uncertain(source, need, row, manual):
    evidence = tuple(row.get('evidence', ()))
    if (need == '保留留白' and row['certainty'] == '有意留白'
            and (manual or row.get('origin') == '原文明示' and evidence)):
        return ReferenceUse('可用', source, row.get('reason', ''), evidence=evidence)
    reason = '需说明替换候选对所求结果的影响' if need == '影响未明' else '需能确定所指的依据'
    status = '反证' if any(e.get('purpose') == '反证' for e in evidence) else row['certainty']
    return ReferenceUse('依赖未决', source, reason + '。' + row.get('reason', ''), evidence=evidence,
                        uncertainty='无法判断' if status == '未知' else status)


def _check_targets(source, need, row, roster, overrides, valid):
    targets = tuple(row['targets'])
    evidence = tuple(row.get('evidence', ()))

    def wait(reason):
        return ReferenceUse('依赖未决', source, reason, evidence=evidence)

    if not targets or any(key not in roster or not valid(roster[key])
                          or not all(map(valid, roster[key].get('evidence', []))) for key in targets):
        return wait('需有效的章节身份出处')
    if row.get('scope') == '部分成员未知':
        return wait('需明确尚未辨认的成员')
    group = row.get('scope') == '群体本身' or any(
        (roster[key].get('attributes') or {}).get('kind') == 'group' for key in targets)
    if need == '完整成员' and group:
        return wait('需列明各个成员')
    if need not in ('身份', '完整成员', '保留留白') and (group or len(targets) != 1):
        return wait('需唯一行动者的依据')
    stage = None
    if need == '具体阶段':
        from .role_changes import supported_role
        roles = overrides.get(targets[0], roster[targets[0]]).get('roles', [])
        stage = supported_role(dict(row, evidence=evidence), filter(valid, roles))
        if not stage:
            return wait('需此处对应具体故事角色的依据')
    return ReferenceUse('可用', source, targets=targets, role_id=stage, evidence=evidence,
                        concealed=row.get("concealed", False), excluded=tuple(row.get("excluded", ())),
                        origin=row.get("origin", "模型推断"))
