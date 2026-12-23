"""章节内人工角色与自动初判分开存放。只有唯一覆盖原出处的阶段可沿用关联。"""
from hashlib import sha256
import json

from fastapi import HTTPException


def supported_role(row, roles):
    """阶段需要所属身份下角色的有效引文，揭示限制不能证明阶段。"""
    if row.get('needs_review') or row['certainty'] != '已确定' or len(row['targets']) != 1:
        return None
    for role in roles:
        if role['id'] != row.get('role_id') or role.get('needs_review'):
            continue
        if any(not c.get('purpose') and not c.get('needs_review')
               and role['start'] <= c['start'] and c['end'] <= role['end'] for c in row['evidence']):
            return role['id']
    return None


def role_links(state, person, roles):
    """不按姓名猜测归属，不把未决或多候选的指代自动落实到某一阶段。"""
    key = person['id']
    rows = [person, *person.get('aliases', []), *person.get('role_questions', [])]
    rows.extend(item for item in state.get('mentions', []) if item['identity_id'] == key)
    for owner in [*state.get('identities', []), state]:
        rows.extend(ref for ref in owner.get('references', [])
                    if ref.get('targets', [owner.get('id')]) == [key]
                    and ref.get('certainty', '已确定') == '已确定')
    links = []
    for row in rows:
        matches = [r['id'] for r in roles if not r.get('needs_review')
                   and r['start'] <= row['start'] and row['end'] <= r['end']]
        assigned = matches[0] if len(matches) == 1 and not row.get('needs_review') else None
        if 'role_id' in row:
            # 同一出处可以描述两人，显式未定也不能因改名而自动落入某个阶段。
            assigned = supported_role(row, roles)
        links.append(dict(start=row['start'], end=row['end'], excerpt=row['excerpt'], role_id=assigned))
    return links


def apply_roles(update, chapter=None, preview=False):
    """预览和保存按同一份身份、原句和角色差异计算，拒绝跨身份覆盖。"""
    changes = update.pop('role_changes', None)
    if not changes:
        return None
    if update.get('identity_changes'):
        raise HTTPException(422, '请分别核对身份调整与角色编辑')
    state = dict(update.get('understanding', chapter.understanding if chapter else None) or {})
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    people = [*state.get('identities', []), *state.get('identity_reading', {}).get('identities', [])]
    groups = dict(state.get('story_roles', {}))
    owners = {role['id']: person['id'] for person in people for role in person.get('roles', [])}
    owners.update({role['id']: key for key, group in groups.items() for role in group['roles']})
    basis = {}
    for key, edits in changes['edits'].items():
        found = [row for row in people if row['id'] == key]
        if len(found) != 1 or found[0].get('needs_review'):
            raise HTTPException(422, '请先核对所属身份')
        person = found[0]
        original = groups.get(key, person).get('roles', [])
        roles = {r['id']: r for r in original}
        if not edits or len({r['id'] for r in edits}) != len(edits):
            raise HTTPException(422, '角色编辑不能为空或重复')
        for edit in edits:
            if owners.setdefault(edit['id'], key) != key:
                raise HTTPException(422, '角色不属于此身份')
            if (edit.get('needs_review') or text[edit['start']:edit['end']] != edit['excerpt']
                    or edit['end'] > len(text)
                    or not all(edit[k].strip() for k in ('name', 'reason', 'id', 'scope', 'excerpt'))):
                raise HTTPException(422, '请核对角色信息及出处')
            if any(not trait.strip() or trait not in edit['excerpt'] for trait in edit.get('traits', [])):
                raise HTTPException(422, '阶段特征须来自角色出处')
            roles[edit['id']] = dict(edit, source='manual', traits=edit.get('traits', []))
        items = list(roles.values())
        if len({(r['name'], r['start'], r['end']) for r in items}) != len(items):
            raise HTTPException(422, '同一出处的角色重复')
        groups[key] = dict(roles=items, links=role_links(state, person, items))
        basis[key] = [person['name'], original, groups[key]]
    token = sha256(json.dumps(basis, sort_keys=True).encode()).hexdigest()
    state['story_roles'] = groups
    if preview:
        return dict(reason='故事角色', evidence=[], conflicts=[], confirmation=token, understanding=state)
    if changes.get('confirmation') != token:
        raise HTTPException(409, '角色或关联已变化，请重新预览')
    update['understanding'] = state
    return None
