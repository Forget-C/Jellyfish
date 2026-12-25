"""章节内人工角色与自动初判分开存放。只有唯一覆盖原出处的阶段可沿用关联。"""
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import json

from fastapi import HTTPException
from sqlalchemy import select

from app.models.directing import StoryboardDraft

from app.schemas.studio.story_identities import StoryDetails
from app.services.chapters.project_recommendations import local_people, review_match, shared_basis
from app.services.studio.story_identities import ProjectStoryGraph
from app.services.studio.project_access import require_project
from app.services.chapters.story_citations import correction_preview
from app.services.chapters.fact_migration import migrate_facts
from app.services.chapters.confirmation_review import digest, field_options, review_options, review_question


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


def reassign(state, people, owners, source, edits, text):
    """只允许同身份拆并，跨身份纠正必须沿用原阶段、出处和编号。"""
    old = owners.get(source)
    found = [p for p in people if p['id'] == old]
    if len(found) != 1 or found[0].get('needs_review') or len(edits) != 1:
        raise HTTPException(422, '请先核对原角色和所属身份')
    groups = state['story_roles']
    roles = groups.get(old, found[0])['roles']
    original = next(r for r in roles if r['id'] == source)
    if original.get('needs_review') or text[original['start']:original['end']] != original['excerpt']:
        raise HTTPException(422, '原角色出处需要重新核对')
    target, rows = next(iter(edits.items()))
    ids = {row['id'] for row in rows}
    if target != old:
        if ids != {source} or any(rows[0].get(k, []) != original.get(k, [])
                                  for k in ('start', 'end', 'excerpt', 'traits', 'scope', 'reason', 'name')):
            raise HTTPException(422, '改归属请保留原角色及出处')
        owners[source] = target
    elif len(rows) == 1:
        if source in ids or owners.get(rows[0]['id']) != old:
            raise HTTPException(422, '只能合并同一身份的不同角色')
    elif source not in ids or ids.intersection(owners) != {source}:
        raise HTTPException(422, '拆分须保留原角色并增加独立阶段')
    if target != old or source not in ids:
        groups[old] = dict(roles=[r for r in roles if r['id'] != source])
    return old


def migrate_actions(state, source, edits):
    """只迁移有唯一阶段证据的动作。身份独立保留，不能随角色改归属。"""
    target, rows = next(iter(edits.items()))
    changed = {source, *(r['id'] for r in rows)}
    for ref in state.get('references', []):
        if ref.get('role_id') not in changed:
            continue
        matches = [r['id'] for r in rows if ref.get('targets') == [target]
                   and supported_role(dict(ref, role_id=r['id']), [r])]
        ref['role_id'] = matches[0] if len(matches) == 1 else None



def related_facts(state, affected):
    """只展示已有章节资料，不从同名对象推算制作选择。"""
    rows = []
    for owner in sorted(affected):
        summary = state.get('summaries', {}).get(owner, {})
        for i in summary.get('events', []):
            rows.append(dict(state['events'][i], kind='剧情事件', owner=owner))
        for indices in summary.get('features', {}).values():
            for i in indices:
                rows.append(dict(state['features'][i], kind='特征', owner=owner))
        for item in state.get('source_mentions', []):
            if any(c['target'] == owner for c in item['candidates']):
                rows.append(dict(item, kind='原文提及', owner=owner))
        for match in state.get('project_matches', []):
            if match['owner'] == owner:
                rows.append(dict(match, kind='项目对应'))
    return rows


async def plan_choices(db, chapter, readable_project):
    """已有方案按章节和场次展示，不推断与哪个同名角色对应。"""
    if readable_project != chapter.project_id:
        raise HTTPException(403, '无权读取故事资料')
    drafts = await db.execute(select(StoryboardDraft.id, StoryboardDraft.name, StoryboardDraft.contexts, StoryboardDraft.candidate_edits)
        .where(StoryboardDraft.chapter_id == chapter.id).order_by(StoryboardDraft.id))
    rows = []
    for draft_id, name, contexts, batches in drafts:
        for scene in sorted(set(contexts or {}) | set(batches or {})):
            confirmed = (contexts or {}).get(scene, {}).get('objects', [])
            candidates = (batches or {}).get(scene, {}).get('items', {}).values()
            for obj in [*confirmed, *candidates]:
                if obj.get('asset_id') or obj.get('image_file_id'):
                    rows.append(dict(kind='已有方案', plan_id=draft_id, plan=name, scene=scene, asset_id=obj.get('asset_id'),
                                     image_file_id=obj.get('image_file_id')))
    if rows:
        # 章节与故事资料可读不代表能查看制作选择。独立的正文和历史恢复不需要这些引用。
        await require_project(db, chapter.project_id, 'read')
        from app.services.directing.workspace import WorkspaceService
        ids = {row['asset_id'] for row in rows if row['asset_id']}
        assets = await WorkspaceService(db, chapter.project_id).assets(asset_ids=ids)
        # 暂存候选可能只有对象编号与图片。不同类别同号时不能猜测对应关系。
        references = Counter((asset.id, image) for asset in assets for image in [None, *asset.image_file_ids])
        if any(references[row['asset_id'], row['image_file_id']] != 1 for row in rows):
            raise HTTPException(409, '无法核实已有方案的制作参考，请重新核对')
    return rows


def apply_roles(update, chapter=None, preview=False, choices=()):
    """预览和保存按同一份身份、原句和角色差异计算，拒绝跨身份覆盖。"""
    changes = update.pop('role_changes', None)
    if not changes:
        return None
    if (changes.get('review') or changes.get('reviews')) and changes.get('selections') is None:
        raise HTTPException(422, '请在确认本章中核对反证')
    if changes.get('project_matches') or (changes.get('retain_in_chapter') and not changes.get('selections')):
        raise HTTPException(422, '请分别核对已保存章节的项目对应和本章确认')
    if update.get('identity_changes'):
        raise HTTPException(422, '请分别核对身份调整与角色编辑')
    state = dict(update.get('understanding', chapter.understanding if chapter else None) or {})
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    source = changes.get('reassignment')
    if changes.get('selections') is not None:
        if changes['edits'] or source:
            raise HTTPException(422, '请分别核对角色调整与本章确认')
        return confirm_assignments(update, changes, state, chapter, text, preview)
    if not changes['edits']:
        raise HTTPException(422, '角色编辑不能为空')
    basis = [text, changes['edits'], source, state, choices]
    previous = state
    state = deepcopy(state)
    groups = state.setdefault('story_roles', {})
    people = [*state.get('identities', []), *state.get('identity_reading', {}).get('identities', [])]
    live = [(role['id'], person['id']) for person in people
            for role in groups.get(person['id'], person).get('roles', [])]
    owners = dict(live)
    if len(owners) != len(live):
        raise HTTPException(422, '角色归属重复，请先核对')
    affected = set(changes['edits'])
    if source:
        affected.add(reassign(state, people, owners, source, changes['edits'], text))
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
        groups[key] = dict(roles=items)
    if source:
        migrate_actions(state, source, changes['edits'])
    for person in people:
        key = person['id']
        if key in affected:
            group = groups[key]
            group['links'] = role_links(state, person, group['roles'])
    migrate_facts(previous, state, text)
    if source and state.get('confirmations'):
        valid = {row['key'] for row in assignment_options(state, text)}
        state['confirmations'] = [row for row in state['confirmations']
                                  if row.get('role_id') != source or row['key'] in valid]
    token = sha256(json.dumps(basis, sort_keys=True).encode()).hexdigest()
    if preview:
        return dict(reason='故事角色', evidence=[*related_facts(state, affected), *choices],
                    conflicts=[], confirmation=token, understanding=state)
    if changes.get('confirmation') != token:
        raise HTTPException(409, '角色或关联已变化，请重新预览')
    update['understanding'] = state
    return None


def assignment_options(state, text):
    """确认仅覆盖当前归属及其依据，不将其他称谓、特征和指代一起锁定。"""
    options = []
    confirmed = [item for item in state.get('confirmations', []) if not item.get('needs_review')]

    def valid(row):
        return (not row.get('needs_review') and row.get('excerpt')
                and text[row['start']:row['end']] == row['excerpt'])

    def include(kind, owner, name, row, **details):
        if not valid(row) or not all(map(valid, row.get('evidence', []))):
            return
        option = dict(kind=kind, owner=owner, name=name,
                      start=row['start'], end=row['end'], excerpt=row['excerpt'],
                      reason=row.get('reason', ''), evidence=row.get('evidence', []), **details)
        key = sha256(json.dumps(option, sort_keys=True).encode()).hexdigest()
        # 唯一平移后复用旧确认键。角色改显示名不改变归属。
        for prior in confirmed:
            if all(prior.get(k) == v for k, v in option.items()
                   if not (kind == 'role' and k == 'name')):
                options.append(dict(option, key=prior['key'], confirmed=True))
                return
        options.append(dict(option, key=key, confirmed=False))

    def unresolved(owner, refs):
        for ref in refs:
            if ref.get('certainty') in ('有意留白', '未知') and ref.get('reason'):
                include('reference', owner, ref['certainty'], ref, candidates=ref.get('candidates', []))

    people = [*state.get('identities', []), *state.get('identity_reading', {}).get('identities', [])]
    ids = Counter(person['id'] for person in people)
    for person in people:
        owner = person['id']
        if ids[owner] != 1 or not valid(person):
            continue
        if all(map(valid, person.get('evidence', []))):
            include('identity', owner, person['name'], person)
            fields = field_options(person, confirmed, valid)
            if fields:
                options[-1]['fields'] = fields
        group = state.get('story_roles', {}).get(owner, person)
        for role in group.get('roles', []):
            include('role', owner, role['name'], role, role_id=role['id'], identity=person['name'],
                    scope=role['scope'], traits=role.get('traits', []))
        for row in person.get('role_questions', []):
            if row.get('reason') and not any(link.get('role_id') and link['start'] == row['start']
                                             for link in group.get('links', [])):
                include('stage', owner, person['name'], row)
        unresolved(owner, person.get('references', []))
    unresolved(None, state.get('references', []))
    return options


def confirm_assignments(update, changes, state, chapter, text, preview):
    """从章节当前有效资料重建可选项，客户端不能补造已核验对象或替换已选依据。"""
    options = assignment_options(state, text)
    available = {row['key']: {k: v for k, v in row.items() if k != 'fields'}
                 for option in options for row in [option, *option.get('fields', [])]}
    reviews = review_options(state, text)
    decision = changes.get('review') or changes.get('reviews')
    if changes.get('review') and changes.get('reviews'):
        raise HTTPException(422, '请只提交一组反证决定')
    for item in changes.get('reviews') or ([decision] if decision else []):
        review_question(state, reviews, item)
    keys = changes['selections']
    if len(set(keys)) != len(keys) or not set(keys) <= available.keys() or (not preview and not keys and not decision):
        raise HTTPException(422, '所选归属或依据无效，请重新核对')
    retain = changes.get('retain_in_chapter', False)
    token = digest([keys, retain, decision])
    if preview:
        existing = assignment_options(chapter.understanding or {}, chapter.raw_text) if chapter else []
        effective = {row['key'] for row in existing}
        conflicts = {item['key']: item for item in state.get('identity_reading', {}).get('field_conflicts', [])}
        for row in options:
            for field in row.get('fields', []):
                if field['key'] in conflicts:
                    field['conflict'] = conflicts[field['key']]
            row['effective'] = row['key'] in effective
            row['retained'] = any(item['key'] == row['key'] for item in state.get('retained', []))
            if row['kind'] == 'role':
                for item in state.get('project_matches', []):
                    if item['owner'] != row['owner']:
                        continue
                    row['project_ids'] = [item['project_identity_id']]
                    for link in item.get('role_matches', []):
                        if link['key'] == row['key']:
                            row['project_role_id'] = link['project_role_id']
                            row['role_decision'] = link['role_decision']
            if row['kind'] == 'identity':
                row['project_ids'] = [item['project_identity_id'] for item in state.get('project_matches', [])
                                      if item['owner'] == row['owner']]
        return dict(reason='确认本章', evidence=options, conflicts=reviews, confirmation=token, understanding=state)
    if changes.get('confirmation') != token:
        raise HTTPException(409, '所选归属已变化，请重新预览')
    previous = state.get('confirmations', [])
    additions = [dict(available[key], confirmed=True) for key in keys if not available[key]['confirmed']]
    if retain:
        retained = {item['key']: item for item in state.get('retained', [])}
        retained.update({key: available[key] for key in keys})
        state['retained'] = list(retained.values())
    update['understanding'] = dict(state, confirmations=previous + additions)
    return None


async def recheck_restored_matches(db, chapter, update, readable_project, previous):
    """历史对应保留当时的判断。当前无权、已失效或版本改变的项目引用不再参与采用。"""
    state = update.get('understanding', chapter.understanding) or {}
    matches = state.get('project_matches')
    if not matches:
        return
    versions = {}
    if readable_project == chapter.project_id == update.get('project_id', chapter.project_id):
        graph = ProjectStoryGraph(db, chapter.project_id)
        for key in dict.fromkeys(row['project_identity_id'] for row in matches):
            try:
                found = await graph.details(StoryDetails(ids=(key,)))
                versions[key] = found.items[0].revision
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
    # 项目本身未改版，章内仍可能已解除或改派对应。恢复不能代替再次确认。
    current = {row['owner']: row for row in previous.get('project_matches', []) if not row.get('needs_review')}
    active, pending = [], list(state.get('pending_project_matches', []))
    for row in matches:
        key = row['project_identity_id']
        linked = current.get(row['owner'], {})
        if (key in versions and row.get('project_revision') == versions[key]
                and linked.get('project_identity_id') == key
                and linked.get('role_matches', []) == row.get('role_matches', [])):
            active.append(row)
        else:
            pending.append(row)
    if len(active) != len(matches):
        update['understanding'] = dict(state, project_matches=active, pending_project_matches=pending)


async def match_role(graph, previous, option, target, local):
    """从章内阶段的已关联身份核对角色，不用同名、演员或制作资源推定。"""
    owner = next((row for row in previous if row['owner'] == option['owner']), None)
    if not owner or owner.get('needs_review'):
        raise HTTPException(422, '请先关联所属项目身份')
    links = owner.get('role_matches', [])
    if any(link['role_id'] == option['role_id'] for link in links):
        raise HTTPException(422, '该阶段已有项目对应，请先核对')
    key = owner['project_identity_id']
    person = (await graph.details(StoryDetails(ids=(key,)))).items[0]
    if reason := await review_match(graph, local, person, owner):
        raise HTTPException(422, reason)
    role = next((r for r in person.roles if r.id == str(target) and r.identity_id == key), None)
    if not role or role.confirmation != 'confirmed':
        raise HTTPException(422, '请选择该身份下已确认的故事角色')
    result = dict(option, project_identity_id=key, project_revision=person.revision,
                  project_role_id=role.id, role_decision=role.decision_id)
    owner['role_matches'] = [*links, result]
    owner['project_revision'] = person.revision
    return result


async def match_project(db, update, chapter, preview, readable_project):
    """仅在章节保存明确指定的对应，绝不通过姓名查找、更新项目或顺带确认。"""
    changes = update.pop('role_changes')
    if readable_project != chapter.project_id or update.get('project_id', readable_project) != readable_project:
        raise HTTPException(403, '无权读取故事资料')
    if (any(changes.get(key) for key in ('edits', 'retain_in_chapter', 'reassignment', 'review', 'reviews'))
            or changes.get('selections') is not None or update.get('identity_changes')):
        raise HTTPException(422, '请单独核对项目对应')
    state = dict(update.get('understanding', chapter.understanding) or {})
    options = assignment_options(state, update.get('raw_text', chapter.raw_text))
    available = {row['key']: row for row in options if row['kind'] == 'identity'}
    matches = changes['project_matches']
    previous = deepcopy(state.get('project_matches', []))
    graph = ProjectStoryGraph(db, chapter.project_id)
    roles = {row['key']: row for row in options if row['kind'] == 'role'}
    people = local_people(state)
    correction = None
    if origin := changes.get('correct_from'):
        if len(matches) != 1 or not matches.keys() <= available.keys():
            raise HTTPException(422, '请单独改派一位本章身份')
        key, target = next(iter(matches.items()))
        owner = available[key]['owner']
        old = next((item for item in previous if item['owner'] == owner), None)
        if not old or old['project_identity_id'] != str(origin) or str(origin) == str(target):
            raise HTTPException(409, '原项目对应已变化或目标相同，请重新核对')
        await graph.project(lock=not preview)
        correction = await correction_preview(graph, chapter, old, state, people[owner], options)
        previous.remove(old)
    if len(matches) == 1 and matches.keys() <= roles.keys():
        key, target = next(iter(matches.items()))
        if roles[key]['owner'] not in {row['owner'] for row in available.values()}:
            raise HTTPException(422, '请核对所属身份的出处')
        rows = [await match_role(graph, previous, roles[key], target, people[roles[key]["owner"]])]
        state['project_matches'] = previous
    else:
        linked = {row['owner'] for row in previous}
        if not matches.keys() <= available.keys() or any(available[k]['owner'] in linked for k in matches):
            raise HTTPException(422, '所选身份无效或已有项目对应')
        targets = {row['project_identity_id'] for row in previous}
        for target in matches.values():
            if str(target) in targets:
                raise HTTPException(422, '本章其他身份已选择该项目身份，请先核对是否应合并本章身份')
            targets.add(str(target))
        found = await graph.details(StoryDetails(ids=tuple(matches.values())))
        for key, item in zip(matches, found.items):
            if reason := await review_match(graph, people[available[key]['owner']], item, {}):
                raise HTTPException(422, reason)
        rows = [dict(available[k], project_identity_id=item.id, project_revision=item.revision,
                     match_basis=shared_basis(people[available[k]["owner"]], item))
                for k, item in zip(matches, found.items)]
        state['project_matches'] = previous + rows
        if pending := state.get('pending_project_matches'):
            resolved = {row['owner'] for row in rows}
            state['pending_project_matches'] = [row for row in pending if row['owner'] not in resolved]
    if correction:
        rows[0]['corrected_from'] = str(origin)
        rows = [dict(rows[0], correction=correction)]
    token = digest(rows)
    if preview:
        return dict(reason='改派本章身份' if correction else '项目对应', evidence=rows, conflicts=[], confirmation=token, understanding=state)
    if changes.get('confirmation') != token:
        raise HTTPException(409, '项目对应已变化，请重新预览')
    update['understanding'] = state
    return None
