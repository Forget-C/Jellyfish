"""章内合并只迁移有明确编号的归属。原项目决定和制作方案保持独立。"""
from app.services.chapters.role_changes import assignment_options, role_links


def related_comparisons(state, people):
    """按原始出处展开支持同一的连通组，不能借第三个称呼避开反证。"""
    links = state.get('identity_reading', {}).get('comparisons', [])
    positions = {(row['start'], row['end']) for person in people
                 for row in [person, *person.get('aliases', []), *person.get('evidence', [])]}
    pairs = [{(row[k]['start'], row[k]['end']) for k in ('left', 'right')} for row in links]
    previous = -1
    while previous != len(positions):
        previous = len(positions)
        for row, pair in zip(links, pairs):
            if positions & pair and row['basis'] in ('明示同一', '独有连续动作'):
                positions.update(pair)
    return [row for row, pair in zip(links, pairs) if pair <= positions]


def merge_conflicts(state, source, target):
    conflicts = []
    left, right = (row.get('attributes', {}) for row in (source, target))
    for key in left.keys() & right.keys():
        if left[key] and right[key] and left[key] != right[key]:
            conflicts.append(dict(reason=f'身份属性不一致，请先核对 {key}', reference=source))
    for link in related_comparisons(state, (source, target)):
        if link.get('needs_review') or link['status'] in ('反证', '暂时独立') or link['basis'] in (
                '误认', '镜像', '分身', '不同时间'):
            conflicts.append(dict(reason=f"{link['left']['name']}、{link['right']['name']}："
                                  f"{link['basis']}，请核对整组归属。{link['reason']}", reference=link))
    return conflicts


def move_confirmations(state, before, old, new, text):
    """用新归属重新计算仍有效的确认键。原确认及出处随合并决定归档。"""
    if not state.get('confirmations'):
        return
    valid = {row['key'] for row in before if row['confirmed']}
    options = assignment_options(state, text)
    updated = {}
    for row in state['confirmations']:
        if row['owner'] in (old, new) and row['key'] in valid:
            for option in options:
                if option['owner'] == new and row['kind'] == option['kind'] and (
                        row['kind'] == 'identity' or
                        all(row.get(k) == option.get(k) for k in ('role_id', 'start', 'end', 'excerpt'))):
                    row = dict(option, confirmed=True)
                    break
        if row['owner'] == old:
            row = dict(row, owner=new)
        updated[row['key']] = row
    state['confirmations'] = list(updated.values())


def migrate_links(state, source, target, roles, before, text):
    """角色按标识保留，候选保留各自的证据及不确定原因。"""
    old, new = source['id'], target['id']
    for item in state.get('project_matches', []):
        if item['owner'] == old:
            item['owner'] = new
    for item in state.get('source_mentions', []):
        for candidate in item['candidates']:
            if candidate['target'] == old:
                candidate['target'] = new
    groups = state.get('story_roles', {})
    if old in groups or new in groups:
        groups.pop(old, None)
        groups[new] = dict(roles=roles, links=role_links(state, target, roles))
    move_confirmations(state, before, old, new, text)
