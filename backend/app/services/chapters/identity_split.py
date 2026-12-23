"""按创作者选中的实际出处拆分。名字相同或仅有候选都不能证明归属。"""
from copy import deepcopy

from fastapi import HTTPException

from app.services.chapters.role_changes import assignment_options, role_links
from app.services.story_facts.source_units import source_units


def position(row):
    return row['start'], row['end']


def anchor(row):
    return {key: row[key] for key in ('start', 'end', 'excerpt')}


def split_references(state, source, item, destination):
    """只有依据单独覆盖一侧才沿用原判。保留排除与旧引文。"""
    old, new = source['id'], item['id']
    for owner in [*state['identities'], state]:
        for ref in list(owner.get('references', [])):
            if old in ref.get('excluded', []):
                ref['excluded'].append(new)
            if old in ref.get('candidates', []):
                ref['candidates'].append(new)
            if old not in ref.get('targets', [owner.get('id')]):
                continue
            key = destination([ref, *[c for c in ref.get('evidence', []) if not c.get('purpose')]])
            if key == new:
                if 'targets' in ref:
                    ref['targets'] = [new if i == old else i for i in ref['targets']]
                if owner is source:
                    source['references'].remove(ref)
                    item.setdefault('references', []).append(ref)
            elif not key:
                ref.setdefault('targets', [old]).remove(old)
                ref.update(certainty='有倾向' if ref['targets'] else '未知', needs_review=True,
                           scope='成员', concealed=False)
            group = state.get('story_roles', {}).get(key, item if key == new else source)
            if ref.get('role_id') and (not key or not any(r['id'] == ref['role_id'] for r in group.get('roles', []))):
                ref.pop('role_id')


def split(state, source, decision, text):
    """新身份只继承所选出处及其独立支持，旧资料随人工决定保留。"""
    old, new, move = source['id'], decision['target'], decision['move']
    mentions = [m for m in state.get('mentions', []) if m['identity_id'] == old]
    candidates = [m for m in state.get('source_mentions', []) if any(c['target'] == old for c in m['candidates'])]
    origins = [row for row in [*source.get('aliases', []), *mentions] if not row.get('needs_review')]
    selectable = [*origins, *(m for m in candidates if not m.get('needs_review'))]
    moved = {position(row) for row in move}
    if (len(moved) != len(move) or position(source) in moved
            or any(anchor(row) not in [anchor(item) for item in selectable] for row in move)):
        raise HTTPException(422, '请选择该身份主出处以外的有效提及')
    kept = {position(row) for row in [source, *origins]} - moved

    def destination(rows):
        spans = {p for row in rows if not row.get('needs_review') for p in kept | moved
                 if row['start'] <= p[0] and p[1] <= row['end']}
        if spans and spans <= moved:
            return new
        return old if spans and spans <= kept else None

    item = dict(**anchor(move[0]), id=new, name=move[0]['excerpt'], source=source['source'])
    roster = state
    if source['source'] == 'automatic':
        roster = state['identity_reading']
        unit = next((i for i, (a, b) in enumerate(source_units(text).values(), 1)
                     if a <= item['start'] and item['end'] <= b), None)
        if not unit:
            raise HTTPException(422, '新身份出处须位于有效原文单元')
        item.update(unit=unit, reason=decision['reason'], attributes={'kind': None}, aliases=[])
        for key in ('roles', 'role_questions', 'evidence'):
            rows = source.get(key, [])
            item[key] = [r for r in rows if destination([r]) == new]
            source[key] = [r for r in rows if destination([r]) == old]
            for row in rows:
                if not destination([row]):
                    roster.setdefault('questions', []).append(dict(row, reason='拆分后归属待核对'))
    else:
        item['mentioned_only'] = source['mentioned_only']
    for alias in list(source.get('aliases', [])):
        if position(alias) in moved:
            source['aliases'].remove(alias)
            if position(alias) != position(item) or alias.get('conditions'):
                item.setdefault('aliases', []).append(alias)
    for row in candidates:
        if position(row) in moved:
            for candidate in row['candidates']:
                if candidate['target'] == old:
                    candidate['target'] = new
        elif position(row) not in kept:
            row.setdefault('question', dict(kind='归属待核对', impact='拆分后同称谓可能指向不同身份',
                                            suggestion='回到原句核对该处所指', counterevidence=[]))
    for match in state.get('project_matches', []):
        if match['owner'] == old and position(match) in moved:
            decision.setdefault('project_matches', []).append(deepcopy(match))
            match['owner'] = new
    roster['identities'].append(item)
    groups = state.get('story_roles', {})
    if old in groups:
        roles = groups.pop(old)['roles']
        for person in (source, item):
            assigned = [r for r in roles if destination([r]) == person['id']]
            if assigned:
                groups[person['id']] = dict(roles=assigned)
        for role in roles:
            if not destination([role]):
                state.setdefault('split_questions', []).append(role)
    split_references(state, source, item, destination)
    for person in (source, item):
        if group := groups.get(person['id']):
            group['links'] = role_links(state, person, group['roles'])
    if confirmations := [r for r in state.get('confirmations', []) if r['owner'] == old]:
        decision['confirmations'] = deepcopy(confirmations)
        options = assignment_options(state, text)
        for row in confirmations:
            if row['kind'] == 'role':
                for option in options:
                    if option.get('role_id') == row['role_id'] and option['owner'] == new:
                        row.update(option, confirmed=True)
    return moved
