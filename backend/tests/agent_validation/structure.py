"""合成结构对照，原样提交后才按候选位置解释关系。"""
from pydantic import ValidationError

from app.core.contracts.source_analysis import StoryEvent

from .handover import candidate


def compound(extra=True):
    response = candidate()
    passages = response['classifications']
    if extra:
        passages[1]['references_note'] = '以下摘录按原文排列'
    links = passages[1]['events'][0]['relations']
    links[0]['subject'] = '递出者甲'
    links[1]['target'] = '物品乙'
    links[2].update(subject='物品乙', target='所有者丙')
    passages[3]['events'][0].update(
        participants=[dict(role='物品', name='眼镜')],
        relations=[dict(subject='眼镜', kind='所属', target='工程师', status='成立')])
    return response


def problems(response):
    """对完整事件之外的每条单独对照也调用实际契约，避免按首个异常计数。"""

    found = {}
    for i, passage in enumerate(response['classifications']):
        for j, event in enumerate(passage['events']):
            names = [p['name'] for p in event.get('participants', [])]
            for k, link in enumerate(event.get('relations', [])):
                try:
                    StoryEvent.model_validate(dict(event, relations=[link]))
                except ValidationError:
                    reasons = []
                    for side, key in [('来源', 'subject'), ('目标', 'target')]:
                        count = names.count(link[key])
                        if count != 1:
                            reasons.append(side + ('缺失' if not count else '同名歧义'))
                    if link['subject'] == link['target']:
                        reasons.append('两端相同')
                    found[i, j, k] = tuple(reasons)
                    print('单关系对照，段/事件/关系', (i, j, k), passage['excerpt'], names, link, reasons)
    print('问题事件', len({pos[:2] for pos in found}), '问题关系', len(found))
    return found


def endpoint(change):
    response = candidate()
    passages = response['classifications']
    event = passages[1]['events'][0]
    link = event['relations'][0]
    if change in ('source', 'both'):
        link['subject'] = '递出者甲'
    if change in ('target', 'both'):
        link['target'] = '物品乙'
    if change == 'self':
        link['target'] = '林渡'
    if change == 'duplicate':
        event['participants'].append(dict(role='旁观者', name='林渡'))
    if change == 'other_event':
        passages[3] = compound(False)['classifications'][3]
    return response
