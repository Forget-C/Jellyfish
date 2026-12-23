"""按章节草稿预演身份调整，正式保存按相同顺序重新计算影响。"""
from copy import deepcopy
from hashlib import sha256
import json

from fastapi import HTTPException

from app.services.chapters.identity_merge import merge_conflicts, migrate_links
from app.services.chapters.role_changes import assignment_options
from app.services.chapters.source_lookup import summarize


def merge(rows, source, target):
    """保留原称谓出处，旧名称和人工决定另随依据存档。"""
    rows.remove(source)
    alias = anchor(source)
    if source.get('attributes'):
        target['attributes'] = {**source['attributes'], **target.get('attributes', {})}
    if source['source'] == 'automatic':
        alias.update(unit=source['unit'], conditions={})
        target['evidence'].append(dict(anchor(source), unit=source['unit'], reason=source['reason']))
        for field in ('evidence', 'roles', 'role_questions'):
            target[field].extend(source[field])
    else:
        target['mentioned_only'] &= source['mentioned_only']
    for item in [alias, *source.get('aliases', [])]:
        if item not in target.setdefault('aliases', []):
            target['aliases'].append(item)
    for ref in source.get('references', []):
        target.setdefault('references', []).append(ref)


def remap_references(state, source, target):
    """合并后按原文位置跨身份核对排除，不能借中间身份绕过。"""
    conflicts = []
    anchors = {}
    for item in [*state['identities'], *state.get('identity_reading', {}).get('identities', [])]:
        if item['id'] == target:
            for row in [item, *item.get('aliases', [])]:
                anchors[position(row)] = ({target}, set())
    for mention in state.get('mentions', []):
        if mention['identity_id'] in (source, target):
            anchors[position(mention)] = ({target}, set())
    for owner in [*state['identities'], state]:
        seen = {}
        for ref in owner.get('references', []):
            key = ref['start'], ref['end']
            if (ref.get('certainty', '已确定') == '已确定'
                    and {source, target} <= set(ref.get('targets', []))):
                conflicts.append(dict(reason='同一处已确定多个参与者，请先核对各自归属', reference=deepcopy(ref)))
            for field in ('targets', 'excluded', 'candidates'):
                if source in ref.get(field, []):
                    ref[field] = list(dict.fromkeys(target if i == source else i for i in ref[field]))
            if ref.get('certainty') == '多候选' and len(ref['targets']) == 1:
                ref['certainty'] = '有倾向'
            targets, excluded = anchors.setdefault(key, (set(), set()))
            targets.update(ref.get('targets', [owner.get('id')]))
            excluded.update(ref.get('excluded', []))
            if targets & excluded or (key in seen and seen[key] != ref):
                conflicts.append(dict(reason='同一出处的指向与人工决定冲突', reference=ref))
            seen[key] = ref
        if seen:
            owner['references'] = list(seen.values())
    return conflicts


def position(row):
    return row['start'], row['end']


def anchor(row):
    return {key: row[key] for key in ('start', 'end', 'excerpt')}


def resolve(state, key):
    """首次人工调整自动发现的身份时保留该提及为身份出处。"""
    people = [*state.setdefault('identities', []), *state.get('identity_reading', {}).get('identities', [])]
    matches = [item for item in people if item['id'] == key]
    if len(matches) > 1:
        raise HTTPException(422, '身份编号重复，请先核对出处')
    if matches:
        return matches[0]
    for mention in state.get('mentions', []):
        if mention['identity_id'] == key:
            item = dict(**anchor(mention), id=key, name=mention['name'], source='manual', mentioned_only=True)
            state['identities'].append(item)
            return item
    return None


def split(state, source, target, move):
    """保留主出处，将指定的其他提及独立建档。排除继承，人工指向按明确选择保留。"""
    old = source['id']
    mentions = [m for m in state.get('mentions', []) if m['identity_id'] == old]
    origins = [*source.get('aliases', []), *mentions]
    moved = {position(row) for row in move}
    if (not move or len(moved) != len(move) or position(source) in moved
            or any(anchor(row) not in [anchor(item) for item in origins] for row in move)):
        raise HTTPException(422, '请选择该身份主出处以外的有效提及')
    item = dict(**anchor(move[0]), id=target, name=move[0]['excerpt'], source='manual',
                mentioned_only=source['mentioned_only'])
    for alias in list(source.get('aliases', [])):
        if position(alias) in moved:
            source['aliases'].remove(alias)
            if position(alias) != position(item) or alias.get('conditions'):
                item.setdefault('aliases', []).append(alias)
    known_positions = {position(row) for row in [source, *origins]}
    for owner in [*state['identities'], state]:
        for ref in list(owner.get('references', [])):
            if old in ref.get('excluded', []):
                ref['excluded'].append(target)
            if old not in ref.get('targets', [owner.get('id')]):
                continue
            supports = {position(row) for row in ref.get('evidence', [])}
            known = known_positions & supports
            if known and known <= moved:
                if 'targets' in ref:
                    ref['targets'] = [target if key == old else key for key in ref['targets']]
                if owner is source:
                    source['references'].remove(ref)
                    item.setdefault('references', []).append(ref)
            elif owner is state and (not known or known & moved):
                ref['targets'].remove(old)
                ref.update(certainty='有倾向' if ref['targets'] else '未知', needs_review=True,
                           scope='成员', concealed=False)
    state['identities'].append(item)
    return moved


def assign_origins(state, source, target, moved):
    """按原词位置及事件范围关联，不从同名的其他场次推断归属。"""
    anchors = {}
    names = []
    for mention in state.get('mentions', []):
        if mention['identity_id'] == source and (moved is None or position(mention) in moved):
            mention['identity_id'] = target
        if mention.get('target') == source and (moved is None or position(mention) in moved):
            mention['target'] = target
        names.append((mention, mention['identity_id'], mention['name']))
    for item in [*state['identities'], *state.get('identity_reading', {}).get('identities', [])]:
        for row in [item, *item.get('aliases', [])]:
            names.append((row, item['id'], item['name']))
        for ref in item.get('references', []):
            anchors.setdefault(position(ref), set()).update(ref.get('targets', [item['id']]))
    for row, key, _ in names:
        anchors.setdefault(position(row), set()).add(key)
    for ref in state.get('references', []):
        anchors.setdefault(position(ref), set()).update(ref['targets'])
    affected = {source, target}
    for feature in state.get('features', []):
        owners = anchors.get(position(feature), set())
        if moved is None and feature.get('identity_id') in affected:
            feature['identity_id'] = target
        elif owners & affected or feature.get('identity_id') in affected:
            feature['identity_id'] = next(iter(owners)) if len(owners) == 1 else None
    for event in state.get('events', []):
        for role in event.get('participants', []):
            owners = {key for row, key, name in names if role['name'] in (name, row['excerpt'])
                      and event['start'] <= row['start'] and row['end'] <= event['end']}
            if moved is None and role.get('identity_id') in affected:
                role['identity_id'] = target
            elif owners & affected or role.get('identity_id') in affected:
                role['identity_id'] = next(iter(owners)) if len(owners) == 1 else None


def apply_changes(update, chapter=None, preview=False):
    """末步可只读预览。前序调整与正式保存必须匹配原预览内容。"""
    changes = update.pop('identity_changes', None)
    if not changes:
        if preview:
            raise HTTPException(422, '请指定身份调整')
        return None
    state = deepcopy(update.get('understanding', chapter.understanding if chapter else None) or {})
    decisions = list(chapter.manual_decisions or []) if chapter else []
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    for index, change in enumerate(changes):
        confirmation = change.pop('confirmation', None)
        old, new = change['source'], change['target']
        source, target = resolve(state, old), resolve(state, new)
        move = change.get('move')
        if source and source['source'] == 'automatic' and move:
            raise HTTPException(422, '请先核对自动身份拆分范围')
        if source and target and source['source'] != target['source']:
            raise HTTPException(422, '请分别核对人工身份与自动清单的归属')
        if not source or source == target or bool(target) == bool(move):
            raise HTTPException(422, '合并需两个不同身份，拆分需新的身份编号')
        evidence = deepcopy([source, *(move or [target])])
        for row in evidence:
            if row.get('needs_review') or text[row['start']:row['end']] != row['excerpt']:
                raise HTTPException(422, '身份出处需要重新核对')
        decision = dict(**change, evidence=evidence)
        if move:
            moved = split(state, source, new, move)
            assign_origins(state, old, new, moved)
            conflicts = []
        else:
            conflicts = merge_conflicts(state, source, target)
            groups = state.get('story_roles', {})
            roles = [role for item in (target, source)
                     for role in groups.get(item['id'], item).get('roles', [])]
            before = assignment_options(state, text)
            if confirmations := [row for row in state.get('confirmations', []) if row['owner'] in (old, new)]:
                decision['confirmations'] = confirmations
            roster = state['identity_reading'] if source['source'] == 'automatic' else state
            merge(roster['identities'], source, target)
            conflicts.extend(remap_references(state, old, new))
            assign_origins(state, old, new, None)
            migrate_links(state, source, target, roles, before, text)
        payload = json.dumps([text, state, decisions, decision], ensure_ascii=False, sort_keys=True)
        token = sha256(payload.encode()).hexdigest()
        if preview and index == len(changes) - 1:
            return dict(reason=change['reason'], evidence=evidence, understanding=summarize(state, text),
                        conflicts=conflicts, confirmation=None if conflicts else token)
        if conflicts or confirmation != token:
            raise HTTPException(409, '请重新预览并确认身份调整')
        decisions.append(decision)
    update.update(understanding=state, manual_decisions=decisions)
    return None
