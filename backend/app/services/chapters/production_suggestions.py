"""只投影本方案已采用、在所选场次有正文出处的制作建议。"""
from hashlib import sha256

from app.core.contracts.directing.common import Contract
from app.services.chapters.explanations import scene_narrative


class ProductionSuggestion(Contract):
    """建议不是候选。参与事件不等于实际出镜，独立制作由用户选择。"""

    id: str
    name: str
    excerpt: str
    start: int
    end: int
    role: str
    identity_id: str | None = None


def scene_suggestions(draft, scene):
    """用本场局部坐标限定模型可返回的对象，不能仅靠同名关联。"""
    reading = draft.adopted_understanding
    narrative = scene_narrative(draft, scene)
    offset = scene.span.start
    suggestions = {}

    def add(row, name, role, key=None):
        start, end = row['start'] - offset, row['end'] - offset
        if start < 0 or end > len(narrative) or narrative[start:end] != row['excerpt']:
            return
        if any(item['start'] < row['end'] and row['start'] < item['end'] and (
                '对象提取' in item.get('exclude', []) or
                (item['category'] != '剧情正文' and '对象提取' not in item.get('keep', [])))
                for item in reading.get('classifications', [])):
            return
        token = sha256(f'{scene.id}:{key}:{start}:{end}:{name}'.encode()).hexdigest()
        suggestions.setdefault(key or token, ProductionSuggestion(
            id=token, name=name, excerpt=row['excerpt'], start=start, end=end, role=role, identity_id=key))

    names = {row['identity_id']: row['name'] for row in reading.get('mentions', [])}
    names.update({row['id']: row['name'] for row in reading.get('identities', [])})
    references = [(row, None) for row in reading.get('references', [])]
    for person in reading.get('identities', []):
        references.extend((row, person['id']) for row in person.get('references', []))
        for row in [person, *person.get('aliases', [])]:
            add(row, person['name'], '仅被谈论' if person['mentioned_only'] else '出镜待核对', person['id'])
    for row in reading.get('mentions', []):
        add(row, row['name'], '出镜待核对', row['identity_id'])
    for row, owner in references:
        if row.get('certainty', '已确定') != '已确定' or row.get('scope') == '部分成员未知':
            continue
        targets = row.get('targets', [owner])
        if len(targets) == 1 and targets[0] in names:
            add(row, names[targets[0]], '出镜待核对', targets[0])
    for event in reading.get('events', []):
        for participant in event['participants']:
            name = participant['name']
            role = participant['role']
            if event['nature'] != '实际发生' or event['layer'] == '转述':
                role = event['nature'] + ' · ' + event['layer'] + ' · ' + role
            elif role not in ('仅被谈论', '实际出镜', '语音角色'):
                role = '参与 · ' + role
            matches = [item for item in suggestions.values() if item.name == name
                       and event['start'] <= item.start + offset and item.end + offset <= event['end']]
            if len(matches) == 1:
                matches[0].role = role
            elif not matches:
                add(event, name, role)
    return list(suggestions.values())
