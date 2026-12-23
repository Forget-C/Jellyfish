"""只在身份初判内按有据的同一判断分组。"""


def connected_groups(size, comparisons):
    """先收齐全部支持边，再核对每一组，不按递交顺序逐对采用。"""
    neighbors = {i: set() for i in range(1, size + 1)}
    for link in comparisons:
        a, b = link['left'], link['right']
        if a == b or a not in neighbors or b not in neighbors:
            raise ValueError('同异判断引用无效')
        if link['basis'] in ('明示同一', '独有连续动作'):
            neighbors[a].add(b)
            neighbors[b].add(a)
    seen = set()
    for i in neighbors:
        if i in seen:
            continue
        stack = [i]
        group = set()
        while stack:
            member = stack.pop()
            if member not in group:
                group.add(member)
                stack.extend(neighbors[member] - group)
        seen.update(group)
        yield sorted(group)


def conflict_reason(members, links, manual, prior):
    """人工记录和已存标识只能由显式核对变更。"""
    if any(link['status'] == '反证' for link in links):
        return '整组存在反证'
    sources = {}
    for link in links:
        if link['status'] == '统一':
            pair = frozenset((link['left'], link['right']))
            origin = (link['start'], link['end'])
            if sources.setdefault(origin, pair) != pair:
                return '多个同一判断复用一处依据，需核对独立支持'
    if any(link['basis'] in ('误认', '镜像', '分身', '不同时间') for link in links):
        return '语境差异尚未解释'
    if any(row['start'] <= anchor['start'] and row['end'] >= anchor['end']
           for row in members for anchor in manual) or any(
               row['start'] == anchor['start'] and row['name'] == anchor['name']
               for row in members[1:] for anchor in prior):
        return '涉及人工决定或既有身份，需核对排除范围'
    if any(row['attributes'] != members[0]['attributes'] for row in members):
        return '身份属性不一致'
    return ''


def resolve_groups(rows, comparisons, manual, prior):
    """保留原序号对应的称呼、原始出处和逐对判断，正式标识归属于合并后的身份。"""
    identities = []
    pending = []
    for link in comparisons:
        if link['basis'] in ('明确不同', '同时独立行动'):
            link['status'] = '反证'
        elif link['basis'] in ('明示同一', '独有连续动作'):
            link['status'] = '统一'
        else:
            link['status'] = '待核对'
            pending.append({k: link[k] for k in ('unit', 'excerpt', 'start', 'end')} |
                           dict(reason=f"{link['basis']}，请核对适用语境。{link['reason']}"))
    for group in connected_groups(len(rows), comparisons):
        members = [rows[i - 1] for i in group]
        first, *others = members
        if not others:
            identities.append(first)
            continue
        indices = set(group)
        links = [link for link in comparisons if {link['left'], link['right']} <= indices]
        if reason := conflict_reason(members, links, manual, prior):
            names = '、'.join(row['name'] for row in members)
            for link in links:
                if link['status'] == '统一':
                    link['status'] = '暂时独立'
            pending.append({k: first[k] for k in ('unit', 'excerpt', 'start', 'end')} |
                           dict(reason=f'{reason}。核对{names}是否混入多人的动作、指代或物品。'))
            identities.extend(members)
            continue
        first['evidence'].extend({k: link[k] for k in ('unit', 'excerpt', 'start', 'end', 'reason')}
                                 for link in links if link['status'] == '统一')
        for row in others:
            if row['name'] == row['excerpt']:
                first['aliases'].append({k: row[k] for k in ('unit', 'excerpt', 'start', 'end')} | dict(conditions={}))
            first['roles'].extend(row['roles'])
            first['role_questions'].extend(row['role_questions'])
            first['aliases'].extend(row['aliases'])
            first['evidence'].extend([{k: row[k] for k in ('unit', 'excerpt', 'start', 'end', 'reason')}, *row['evidence']])
        identities.append(first)
    for link in comparisons:
        for key in ('left', 'right'):
            row = rows[link[key] - 1]
            link[key] = {k: row[k] for k in ('unit', 'excerpt', 'start', 'end', 'name')}
    order = {row['id']: i for i, row in enumerate(rows)}
    identities.sort(key=lambda row: order[row['id']])
    return identities, pending
