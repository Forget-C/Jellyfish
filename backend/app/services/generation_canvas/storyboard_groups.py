"""分镜索引与系统生成身份共同标识自动外壳，人工组织不按成员数量推断来源。"""
import re
from uuid import NAMESPACE_URL, uuid5


def automatic_singletons(canvas_id, storyboard, groups):
    """识别历史镜头组、公共组和设计堆叠，兼顾整章分场和堆叠冲突后缀。"""
    if not storyboard:
        return set()
    shots = storyboard['shots']
    automatic = {shot['group_id'] for shot in shots}
    stacks = {f"storyboard-stack-{shot['shot_id']}": shot['card_id'] for shot in shots}
    stacks['storyboard-stack-shared'] = None
    for prefix in ['', *(f"scene:{scene['start']}:" for scene in storyboard.get('scenes', []))]:
        seed = f'scene-storyboard:{canvas_id}:{prefix}'
        automatic.add(uuid5(NAMESPACE_URL, seed + 'common').hex)
        if prefix:
            stacks[uuid5(NAMESPACE_URL, seed + 'storyboard-stack-shared').hex] = None
    released = set()
    for group in groups:
        if len(group['card_ids']) != 1:
            continue
        key = group['id']
        if group.get('kind') != 'stack':
            if key in automatic:
                released.add(key)
            continue
        base = key if key in stacks else re.sub(r'-[0-9a-f]{8}$', '', key)
        member = group['card_ids'][0]
        if base in stacks and (member == stacks[base] or member in storyboard['origins']):
            released.add(key)
    return released
