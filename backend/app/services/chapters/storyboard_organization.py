"""批量提取终态后，只归组仍有效的候选。"""
import re
from collections import Counter, defaultdict
from copy import deepcopy

from fastapi import HTTPException
from sqlalchemy import select

from app.models.task import Task
from app.schemas.source_explanations import PRONOUNS
from app.models.directing import StoryboardDraft
from app.services.chapters import storyboard_batches, storyboard_undo
from app.services.chapters.storyboard_context import SceneContext
from app.services.chapters.explanations import division_evidence, identity_basis, object_explanations, object_notes, scene_narrative
from app.services.chapters.storyboard_identity import OrganizationReport, overview
from app.services.chapters.storyboard_objects import action_subjects, production_group
from app.services.chapters.storyboards import read_draft
from app.services.directing.storyboard_scope import source_span


def member_basis(item):
    """手动整理固定受理时的成员出处与归属，供领取、交付和过期报告共用。"""
    obj = item.candidate
    return dict(scene=item.scene_id, task=item.task_id, name=obj.name, excerpt=obj.excerpt,
                story=item.story_id or obj.id, appearance=item.appearance_id, adopted=item.adopted)


async def members(db, task, *, lock=False, positions=None, reviewed=None):
    """失败场次的回退候选不作为本轮成功结果。"""
    row = await db.get(StoryboardDraft, task.target_id, with_for_update=lock, populate_existing=lock)
    if not row or row.stage != 'configure':
        return row, {}
    draft = read_draft(row)
    review = await overview(db, task.project_id, draft)
    if reviewed is not None:
        reviewed.extend(review.items)
    appearances = dict(draft.appearances)
    names = dict(draft.story_names)
    automatic = (row.organization_state or {}).get('automatic_names', {})
    staged = dict(draft.candidate_edits)
    contexts = dict(draft.contexts)
    waiting = row.waiting_by_scene
    latest_tasks = dict(draft.object_task_ids)
    confirmed = {obj.id for context in contexts.values() for obj in context.objects}
    targets = task.input_snapshot.get('manual_targets')
    basis = task.input_snapshot.get('manual_basis')
    batch = task.input_snapshot.get('organization_sources') or task.result or {}
    # 人工移入的目标即使没有自身的编辑记录，也不能再被自动移走或整合删除。
    destinations = {edit.story_id for edits in staged.values() for edit in edits.items.values() if edit.story_id}
    destinations.update(obj.story_id or obj.id for context in contexts.values()
                        for obj in context.objects if obj.id in context.manual_memberships)
    result = {}
    scenes = {scene.id: scene for scene in draft.scenes}
    for item in review.items:
        obj = item.candidate
        scene = item.scene_id
        story = item.story_id or obj.id
        if positions is not None:
            positions[obj.id] = (story, scene, item.appearance_id)
        if basis is not None and basis.get(obj.id) != member_basis(item):
            continue
        if targets and obj.id in targets and targets[obj.id] != item.task_id:
            continue
        fresh = scene in batch and batch[scene] == item.task_id and not item.adopted
        if targets:
            fresh = obj.id in targets and targets[obj.id] == item.task_id and not item.adopted
        elif scene in batch and not fresh:
            continue
        if item.match_ids or item.read_only or (not item.adopted and obj.id in confirmed):
            continue
        edits = staged.get(scene)
        edit = edits.items.get(obj.id) if edits and not item.adopted else None
        profile = appearances.get(story, {}).get(item.appearance_id, {})
        # 本场文字和参考随成员保留，只有明确的归属和形象决定限制跨场移动。
        shared_anchor = not targets and not fresh and 'description' in profile
        protected = bool(scene in contexts and obj.id in contexts[scene].manual_memberships
                         or edit and (edit.story_id or edit.appearance_id)
                         or not item.adopted and (story in destinations or 'description' in profile and not shared_anchor))
        result[obj.id] = dict(id=obj.id, kind=obj.kind, scene=scene, task=item.task_id, fresh=fresh,
                              unknown=not item.task_id and not getattr(obj, 'manual_scene_id', None),
                              edited=bool(edit and edit.changed()), adopted=item.adopted, protected=protected,
                              requested=bool(targets and obj.id in targets), story=story, appearance=item.appearance_id, label=profile.get('name'),
                              name=obj.name, description=obj.description, excerpt=obj.excerpt,
                              group_name=names.get(story))
        source, default = production_group(draft, scenes[scene], obj)
        if source:
            result[obj.id]['source_identity_id'] = source
            result[obj.id]['default_production'] = story == default
        # 只在 Worker 内比对，参考图和授权内容不交给文本模型。
        result[obj.id]['guard'] = (item.asset_id, item.image_file_id, item.reason_code == 'image_changed',
                                   appearances.get(story), (row.task_ids or {}).get(scene), waiting.get(scene),
                                   latest_tasks.get(scene))
        if shared_anchor:
            result[obj.id]['fixed_appearance'] = True
        if story in names and automatic.get(story) == names[story]:
            result[obj.id]['automatic_name'] = True
        if scene in contexts and obj.id in contexts[scene].merged_sources:
            result[obj.id].update(aliases=contexts[scene].merged_aliases.get(obj.id, []),
                                  other_excerpts=contexts[scene].merged_sources[obj.id])
    return row, result


def draft_scene_context(draft):
    """每场原文和有效解释只传一份，不按对象重复。"""
    saved = dict(draft.contexts)
    contexts = []
    for scene in draft.scenes:
        text = scene_narrative(draft, scene)
        explanations = object_explanations(draft, scene)
        clues = division_evidence(saved.get(scene.id), text, explanations, scene)
        contexts.append(dict(scene=scene.id, title=scene.title, predecessor=scene.predecessor_id,
                             text=text, source_start=scene.span.start, explanations=explanations,
                             clues=[dict(id=f'{scene.id}:{index}', **clue) for index, clue in enumerate(clues)],
                             notes=object_notes(draft, scene)))
        if subjects := list(action_subjects(draft, scene, text)):
            contexts[-1]['subjects'] = subjects
    return contexts


def proposals(inputs):
    """场所和设备可交叉核对用途，旧成员仅参与本轮增量关系。"""
    def family(item):
        return 'character' if item['kind'] == 'character' else 'setting'

    by_kind = defaultdict(list)
    for item in inputs.values():
        by_kind[family(item)].append(item)

    def comparable_pair(item, other):
        if item['scene'] == other['scene']:
            if item['id'] == other['id']:
                return False
            if item['story'] == other['story']:
                return bool(item.get('default_production') and other.get('default_production')
                            and item['appearance'] == other['appearance'] and item['fresh'] and other['fresh'])
            return item['requested'] and other['requested']
        # 同一原文身份沿用默认制作归属，只有制作资料发生分歧才需要核对。
        if (item.get('default_production') and other.get('default_production')
                and item['story'] == other['story'] and item['appearance'] == other['appearance']
                and item['description'] == other['description']):
            return False
        return (item['story'] != other['story'] or item['appearance'] != other['appearance']
                or item['requested'] and other['requested'])

    # 已保护的成员只作查证。当没有可调整的关系时直接生成报告。
    candidates = [item for item in inputs.values() if any(
        (item['fresh'] or other['fresh'] or item['requested'] or other['requested']) and comparable_pair(item, other)
        for other in by_kind[family(item)])]
    active = {family(item) for item in candidates if not item['protected'] and (item['fresh'] or item['requested'])
              and any(not other['protected'] and comparable_pair(item, other)
                      for other in by_kind[family(item)])}
    # 手动整理时，环境和细节可以属于不同类型。
    requested = defaultdict(list)
    for item in inputs.values():
        if item['requested']:
            requested[item['scene']].append(item)
    comparable = {item['id'] for item in candidates if family(item) in active}
    for rows in requested.values():
        if len({item['kind'] for item in rows}) > 1:
            comparable.update(item['id'] for item in rows)
    return [{key: value for key, value in item.items() if key != 'guard'}
            for item in inputs.values() if item['id'] in comparable]


def _automatic(entries, positions, manual):
    """纠正分类与拆组只更改范围内完整的自动身份，不迁移既有参考或人工决定。"""
    owners = {item['story'] for item in entries}
    included = {item['id'] for item in entries}
    if any(story in owners and key not in included for key, (story, _, _) in positions.items()):
        return False
    return all(not (item['protected'] or item.get('fixed_appearance') or item['unknown'] or item['adopted'] or item['edited'] or item['guard'][0]
                    or item['group_name'] and not item.get('automatic_name'))
               and (item['fresh'] or not manual) for item in entries)


def _split(group, entries, positions, names, automatic, assignments, reasons):
    """原身份留给包含锚点的一侧。另一侧复用成员自身编号，不复制旧组形象与参考。"""
    keys = set(group.members)
    subset = set(group.split_members)
    if not subset < keys or len({item['story'] for item in entries}) != 1:
        return
    owner = entries[0]['story']
    if owner in subset:
        subset = keys - subset
    moving = [item for item in entries if item['id'] in subset]
    target = moving[0]['id']
    if target in names or any(story == target for story, _, _ in positions.values()):
        return
    if any(item['appearance'] != 'default' for item in entries):
        reasons.update((key, 'suggestion') for key in keys)
        return
    names[target] = automatic[target] = moving[0]['name']
    names[owner] = automatic[owner] = next(item['name'] for item in entries if item['id'] not in subset)
    reasons.update((key, 'existing') for key in keys)
    for item in moving:
        key = item['id']
        positions[key] = (target, item['scene'], 'default')
        assignments[key] = dict(story=target, appearance='default', kind=item['kind'], description=item['description'], task=item['task'])


def _mentions(source, start, end, scene, name, counts):
    # 在原文检查称呼的起点，不能通过截短引文把「助理工程师」归到「工程师」。
    pos = source.find(name, start, end)
    if pos < 0 or (pos and source[pos - 1].isalnum()):
        return False
    after = pos + len(name)
    if name[-1].isascii() and after < len(source) and source[after].isascii() and source[after].isalnum():
        return False
    return not any(other_scene == scene and other != name and other.startswith(name)
                   and source.startswith(other, pos) for other_scene, other in counts)


def _source_quote(item, quote, sources, pronoun):
    """补引须在本场唯一定位。代词由同一处注解指回成员，其他引文必须直接提及。"""
    scenes, counts, _ = sources
    scene, name = item['scene'], item['name']
    source = scenes[scene]['text']
    if not name or counts[scene, name] != 1:
        return False
    try:
        start, end = source_span(source, quote)
    except ValueError:
        return False
    if pronoun:
        subjects = [ref for ref in scenes[scene].get('subjects', []) if start <= ref['start'] < end]
        return (len(subjects) == 1 and quote not in PRONOUNS and subjects[0]['start'] == start
                and subjects[0]['end'] <= end and subjects[0]['subject'] is not None
                and (subjects[0]['subject'] == item['source_identity_id'] if item.get('source_identity_id')
                     else name in subjects[0]['names']))
    return (name in quote and any(c.isalnum() for c in quote.replace(name, ''))
            and _mentions(source, start, end, scene, name, counts))


def _supported_parts(group, entries, redirects, originals, sources=None):
    """移除失效关系后，只保留可独立核实的连通分量，并按原场次顺序选择组名。"""
    members = {item['id']: item for item in entries}
    names = {item['name'] for item in entries}

    def quoted(item, text):
        quote = text.strip()
        if not quote or quote in names or quote == item['name']:
            return False
        pronoun = quote.startswith(tuple(PRONOUNS))
        if not pronoun and (quote in item['excerpt'] or quote in item['description'] or quote in item.get('other_excerpts', [])):
            return True
        return bool(sources and group.links and _source_quote(item, quote, sources, pronoun))

    if not group.links:
        sources = [item for item in entries if quoted(item, group.evidence)]
        if len(sources) == len(entries) or (sources and len(names) > 1 and all(name in group.evidence for name in names)):
            yield entries
        return
    edges = defaultdict(set)
    for link in group.links:
        # 同场重复只由 _consolidate 核对，不能再充当跨场身份证据。
        if link.basis == 'duplicate':
            continue
        left = members.get(redirects.get(link.left, link.left))
        right = members.get(redirects.get(link.right, link.right))
        if not left or not right or left['scene'] == right['scene'] or left['kind'] != right['kind']:
            continue
        missing = [key for key, quote in ((link.left, link.left_quote), (link.right, link.right_quote))
                   if key not in originals or not quoted(originals[key], quote)]
        if sources and id(link) in sources[2]:
            sources[2][id(link)].update(missing=missing, reason='invalid_evidence' if missing else 'conflict')
        if not missing:
            edges[left['id']].add(right['id'])
            edges[right['id']].add(left['id'])
    visited = set()
    for start in members:
        if start in visited or start not in edges:
            continue
        reached = set()
        pending = {start}
        while pending:
            key = pending.pop()
            reached.add(key)
            pending.update(edges[key] - reached)
        visited.update(reached)
        yield [item for key, item in members.items() if key in reached]


def group_plan(group, entries, positions, manual):
    """补提只扩展到同一证据链内的完整自动身份。未选成员、人工命名和确认身份保留原位。"""
    if len(entries) < 2 or len({item['kind'] for item in entries}) != 1:
        return None
    if not any(item['fresh'] for item in entries):
        return None
    included = {item['id'] for item in entries}
    outside = {story for key, (story, _, _) in positions.items() if key not in included}
    anchors = {item['story'] for item in entries if item['adopted'] or item.get('fixed_appearance') or (manual and not item['fresh'])
               or (item['group_name'] and not item.get('automatic_name')) or item['story'] in outside}
    if len(anchors) > 1:
        return None
    names = {item['name'] for item in entries}
    if len({item['scene'] for item in entries}) < 2:
        return None
    default_story = next((item['story'] for item in entries if item.get('default_production')), entries[0]['story'])
    story = next(iter(anchors), default_story)
    if not manual:
        entries = [dict(item, fresh=True) if item['story'] != story else item for item in entries]
    formal = group.formal_name if group.formal_name and any(
        group.formal_name in item['excerpt'] for item in entries) else None
    name = formal or (group.representative if group.representative in names else entries[0]['name'])
    return story, name, entries


def _place_group(entries, story, profiles, positions, pending):
    """以完整分组核对可沿用的形象，并在解析同名形象后检查同场重复。"""
    fresh = {item['id'] for item in entries if item['fresh']}
    used = {(scene, look) for key, (owner, scene, look) in positions.items() if owner == story and key not in fresh}
    existing = {look for _, look in used}
    planned = {}
    # 先解析本轮明确的形象，避免无形象信息的成员因出现顺序早而被当成默认形象。
    for item in sorted(entries, key=lambda member: member['appearance'] == 'default'):
        if not item['fresh']:
            continue
        key = item['appearance']
        if item.get('temporary'):
            key = 'default'
        elif key == 'default' and len(existing) == 1:
            key = next(iter(existing))
        elif key == 'default' and len(existing) > 1:
            pending.add(item['id'])
        elif item['label']:
            matches = [k for k, profile in profiles.items() if profile.get('name') == item['label']]
            if len(matches) > 1 and key not in matches:
                pending.add(item['id'])
            if len(matches) == 1:
                key = matches[0]
            if item['id'] not in pending:
                profiles.setdefault(key, {'name': item['label']})
                existing.add(key)
        if item['id'] in pending:
            planned[item['id']] = (story, item['scene'], 'default')
            continue
        slot = item['scene'], key
        if slot in used:
            return None
        used.add(slot)
        planned[item['id']] = (story, *slot)
    return planned


def _suggestions(entries, positions, draft, reasons, suggestions):
    """同一证据链中的已确认成员只能整体建议，歧义或同场碰撞不能暗选。"""
    confirmed = [item for item in entries if item['adopted']]
    if len({item['story'] for item in confirmed}) < 2:
        return False
    manual = any(item['requested'] for item in entries)
    anchors = [item for item in confirmed if manual and not item['requested']]
    anchor = next(iter(anchors), confirmed[0])
    target = anchor['story']
    reasons[anchor['id']] = 'existing'
    moves = [item for item in confirmed if (not manual or item['requested']) and item['story'] != target]
    occupied = {scene for story, scene, look in positions.values() if story == target and look == anchor['appearance']}
    ambiguous = (len({item['story'] for item in anchors}) > 1 or len({item['kind'] for item in confirmed}) != 1
                 or len({look for story, _, look in positions.values() if story == target}) > 1)
    conflict = len({item['scene'] for item in moves} - occupied) != len(moves)
    for item in moves:
        key = item['id']
        profile = draft.appearances.get(item['story'], {}).get(item['appearance'], {})
        if conflict or profile.get('description'):
            reasons[key] = 'conflict'
        elif ambiguous or item['label'] != anchor['label'] or key in suggestions:
            suggestions.pop(key, None)
            reasons[key] = 'ambiguous'
        else:
            suggestions[key] = dict(anchor=anchor['id'], target=target, look=anchor['appearance'])
            reasons[key] = 'suggestion'
    return True


def _detail_pair(group, valid, draft):
    """细节只能收回到同场且同时核对的所属对象，不参与身份合并。"""
    if len(valid) != 2 or len(group.links) != 1:
        return False
    link = group.links[0]
    entries = {item['id']: item for item in valid}
    if {link.left, link.right} != entries.keys():
        return False
    owner, part = entries[link.left], entries[link.right]
    if owner['scene'] != part['scene'] or (part['adopted'] and not owner['adopted']):
        return False
    if not (owner['requested'] and part['requested'] or owner['fresh'] and part['fresh']):
        return False
    if link.left_quote not in owner['excerpt'] or link.right_quote not in part['excerpt']:
        return False
    context = draft.contexts.get(owner['scene'])
    return not context or sorted(group.members) not in context.independent_pairs


def _consolidate(group, valid, reviewed, draft, positions, reasons, duplicates):
    """只处理双端逐字对应且明确同形象的同场重复，不用姓名推断重复。"""
    entries = {item['id']: item.copy() for item in valid}
    redirects = {}
    for link in group.links:
        left, right = entries.get(link.left), entries.get(link.right)
        if link.basis != 'duplicate' or not left or not right or left == right:
            continue
        if not (left['requested'] and right['requested'] or left['fresh'] and right['fresh']):
            continue
        if any(left[field] != right[field] for field in ('scene', 'kind', 'appearance', 'label')):
            continue
        if (link.left_quote not in left['excerpt'] or link.right_quote not in right['excerpt']
                or link.left_quote == left['name'] or link.right_quote == right['name']):
            continue
        keep, other = (right, left) if right['adopted'] and not left['adopted'] else (left, right)
        key, extra = keep['id'], other['id']
        scene = keep['scene']
        if scene in draft.contexts and sorted([key, extra]) in draft.contexts[scene].independent_pairs:
            continue
        if other['adopted'] or other['edited'] or any(item['protected'] or item['unknown'] for item in (keep, other)):
            duplicates[extra] = key
            reasons[extra] = 'conflict'
            continue
        context = draft.contexts.setdefault(scene, SceneContext())
        batch = other['task']
        pending = {item.candidate.id for item in reviewed if item.scene_id == scene and not item.adopted}
        if context.partial_object_task == batch and context.pending_object_ids is not None:
            pending = set(context.pending_object_ids)
        if extra not in pending or key in context.matched_objects.values():
            reasons[extra] = 'ambiguous'
            continue
        pending.remove(extra)
        if keep['adopted'] and (keep['description'], keep['name']) != (other['description'], other['name']):
            context.matched_objects[extra] = key
            pending.add(key)
        context.partial_object_task = batch if pending else None
        context.pending_object_ids = sorted(pending) or None
        if not pending:
            context.reviewed_task = batch
        context.merge_evidence(key, keep['name'], extra, other['name'], other['excerpt'])
        if not keep['adopted'] and not keep['edited'] and other['description'] and other['description'] != keep['description']:
            keep['description'] = '；'.join(filter(None, (keep['description'], other['description'])))
        for source, target in redirects.items():
            if target == extra:
                redirects[source] = key
        redirects[extra] = key
        positions.pop(extra)
        entries.pop(extra)
        reasons[extra] = 'merged'
        reasons[key] = 'existing'
    return list(entries.values()), redirects


def _separation(row, stories, basis):
    """保护同一建议链内各身份，不因更换锚点或经第三个身份串联而失效。"""
    changed = False
    for decision in (row.organization_state or {}).get('separate', []):
        if len(stories.intersection(decision['stories'])) < 2:
            continue
        if all(basis.get(key) == value for key, value in decision['basis'].items()):
            return 'independent'
        changed = True
    return 'review' if changed else None


def preview(row, task, original, groups, result, context, positions, reviewed):
    """在读取时的副本上执行相同规则，保留模型查证所需的关联成员。"""
    if not row or row.stage != 'configure':
        return []
    links = {id(link): dict(link.model_dump(), evidence=group.evidence, effective=False,
                            reason='invalid', missing=[])
             for group in groups for link in group.links if link.basis not in ('related', 'detail', 'duplicate')}
    survivors = {}
    trial = {**result, 'assignments': {}, 'link_checks': links, 'survivors': survivors}
    from app.output_tracing import organization_stage
    with organization_stage('organization.preview', trial):
        _apply(deepcopy(row), task, original, groups, trial, context, positions.copy(), reviewed, original)
    # 未选成员只提供保留归属，参与逐边核对，但不扩大本轮可操作名单。
    entries = {key: dict(story=item['story'], reason='protected' if item['protected'] else 'existing')
               for key, item in original.items()}
    entries.update((item['id'], item) for item in trial['report']['entries'])
    for link in links.values():
        # 证据仍指向原始端点，关系是否生效按同场去重后保留的成员核对。
        left, right = (entries.get(survivors.get(key, key)) for key in (link['left'], link['right']))
        if not left or not right or link['missing']:
            continue
        if link['reason'] == 'conflict' and left['story'] == right['story']:
            link.update(effective=True, reason='existing')
        else:
            blocked = {left['reason'], right['reason']}
            link['reason'] = next((r for r in ('protected', 'independent', 'expired', 'ambiguous', 'suggestion')
                                   if r in blocked), link['reason'])
    result['links'] = list(links.values())
    related = defaultdict(set)
    for group in groups:
        if group.links:
            for link in group.links:
                related[link.left].add(link.right)
                related[link.right].add(link.left)
        else:
            anchor = group.members[0]
            for key in group.members[1:]:
                related[key].add(anchor)
                related[anchor].add(key)
    return [dict(id=item['id'], story=item['story'], appearance=item['appearance'],
                 reason='invalid_evidence' if item['reason'] == 'invalid' else item['reason'],
                 related=sorted(related[item['id']] - {item['id']}))
            for item in trial['report']['entries']]


async def deliver(db, task, original, groups, result, context):
    """锁内重读本轮成员，跳过已编辑、换批、删除或已确认的候选。"""
    positions = {}
    reviewed = []
    row, current = await members(db, task, lock=True, positions=positions, reviewed=reviewed)
    if not row or row.stage != 'configure':
        return
    from app.output_tracing import organization_stage
    with organization_stage('organization.apply', result):
        _apply(row, task, original, groups, result, context, positions, reviewed, current)
    # 终态结果会替换等待期间的逐场任务表，保留未进入整理的来源供重开核对。
    sources = task.input_snapshot.get('organization_sources') or task.result
    if sources and not task.input_snapshot.get('manual_targets'):
        result['sources'] = sources
        participating = {(original[key]['scene'], original[key]['task'])
                         for key in result['participants'] if key in original}
        result['excluded_scenes'] = sorted(scene for scene, key in sources.items()
                                           if (scene, key) not in participating)
    result['report']['corrections'] = result.pop('corrections', [])
    result['report']['preview'] = result.pop('preview')
    result['report']['links'] = result.pop('links', [])


def _share_appearance(group, entries, planned, profiles, conflicts):
    """首次整合只提取每场都有的完整短语，避免从否定或相反描述中截取相同字串。"""
    if not group.description.strip() or not all(item['fresh'] and not item['edited'] for item in entries):
        return {}
    looks = {planned[item['id']][2] for item in entries}
    if len(looks) != 1:
        return {}
    look = next(iter(looks))
    profile = profiles.get(look, {})
    if 'description' in profile:
        return {}

    def phrases(text):
        return [part.strip() for part in re.split(r'[，,。；;、]', text) if part.strip()]

    shared = set(phrases(group.description))
    local = {item['id']: phrases(item['description']) for item in entries}
    if not shared or not all(shared.issubset(parts) for parts in local.values()):
        conflicts.update(local)
        return {}
    profiles[look] = {**profile, 'description': group.description.strip()}
    return {key: '，'.join(part for part in parts if part not in shared) for key, parts in local.items()}


def _ordered_proposals(groups, original):
    # 同场从属、空间与细节不占用跨场身份；同场重复、分类纠正和拆组仍须独立核实。
    relations, chains, others = [], [], []
    for group in groups:
        rows = [original[key] for key in group.members if key in original]
        bases = {link.basis for link in group.links}
        scenes = {item['scene'] for item in rows}
        if bases.intersection({'related', 'detail'}) or (bases == {'space'} and len(scenes) == 1):
            relations.append(group)
        elif (bases and bases <= {'continuity', 'action'} and len(scenes) == len(group.members)
              and all(not (item['adopted'] or item['protected'] or item['unknown'] or item['edited']) for item in rows)):
            chains.append(group)
        else:
            others.append(group)
    return relations, others + storyboard_batches.combine(chains)


def _changed_dependencies(original, current, positions, unchanged, groups):
    """交付时沿原归属、现归属和共同提议传播变化，避免只应用失效方案的一部分。"""
    if original is current:  # 预演仍使用同一份冻结成员。
        return set()
    owners = defaultdict(set)
    changed = set()
    for key, item in original.items():
        owners[item['story']].add(key)
        if item != current.get(key) or item['scene'] not in unchanged:
            changed.add(key)
    for key, (story, _, _) in positions.items():
        if story in owners:
            owners[story].add(key)
            if key not in original:
                changed.add(key)

    neighbors = defaultdict(set)
    for members in [*owners.values(), *(group.members for group in groups)]:
        if not members:
            continue
        first = next(iter(members))
        neighbors[first].update(members)
        for key in members:
            neighbors[key].add(first)
    pending = list(changed)
    while pending:
        for key in neighbors[pending.pop()] - changed:
            changed.add(key)
            pending.append(key)
    return changed


def _apply(row, task, original, groups, result, context, positions, reviewed, current):
    """按本次读取的草稿投影整理结果，预演和正式写入走同一套规则。"""
    initial = positions.copy()
    targets = task.input_snapshot.get('manual_targets')
    snapshot = storyboard_undo.capture(row) if targets else None
    outside = {value[0] for key, value in initial.items() if targets and key not in targets}
    details = {}
    duplicates = {}
    suggestions = {}
    conflicts = {key for key, value in result.get('decisions', {}).items() if value['outcome'] == 'ambiguous'}
    participants = set(result.get('participants', []))
    decisions = result.get('decisions', {})
    evidence = {key: value['evidence'][:500] for key, value in decisions.items()}
    reasons = {key: value['outcome'] for key, value in decisions.items()}
    # 补分析属于本次任务的冻结输入，草稿本身只保存划分时确认的线索。
    before = {item['scene']: dict(item, clues=[clue for clue in item['clues'] if not clue['id'].startswith('supplement:')])
              for item in context}
    sources = before, Counter((item['scene'], item['name']) for item in original.values()), result.get('link_checks', {})
    unchanged = {item['scene'] for item in draft_scene_context(read_draft(row)) if before.get(item['scene']) == item}
    basis = {item['scene']: identity_basis(item['explanations'], item['notes']) for item in context}
    assignments = result['assignments']
    draft = read_draft(row)
    appearances = dict(draft.appearances)
    names = dict(draft.story_names)
    automatic = dict((row.organization_state or {}).get('automatic_names', {}))
    relations, groups = _ordered_proposals(groups, original)
    changed = _changed_dependencies(original, current, initial, unchanged, groups)
    # 同一成员同时出现在不同身份方案时，不能因模型的输出顺序提前占用它。
    proposed = defaultdict(set)
    for group in groups:
        membership = frozenset(group.members)
        for key in membership:
            proposed[key].add(membership)
    for group in [*relations, *groups]:
        keys = set(group.members)
        for key in keys - assignments.keys():
            if key not in conflicts:
                evidence[key] = group.evidence[:500]
            reasons[key] = 'ambiguous' if len(proposed[key]) > 1 else 'invalid'
        if keys & changed:
            reasons.update((key, 'expired') for key in keys)
            continue
        if len(keys) != len(group.members):
            continue
        valid = [item for key, item in original.items() if key in keys and len(proposed[key]) <= 1 and key in positions and key not in assignments
                 and item['scene'] in unchanged and item == current.get(key)]
        if any(link.basis == 'related' for link in group.links):
            if len(valid) == 2 and len(group.links) == 1 and {item['kind'] for item in valid} == {'scene', 'prop'}:
                link = group.links[0]
                if ({link.left, link.right} == keys and link.left_quote in original[link.left]['excerpt']
                        and link.right_quote in original[link.right]['excerpt']):
                    reasons.update((key, 'independent') for key in keys)
            continue
        if any(link.basis == 'detail' for link in group.links):
            if _detail_pair(group, valid, draft):
                link = group.links[0]
                details[link.right] = link.left
                reasons[link.left] = 'existing'
                reasons[link.right] = 'suggestion'
            continue
        # 整条制作关系一起核对，防止通过不明成员间接合并已区分的身份。
        # 旧归属仍保留的成员也约束整组身份，即使本轮只提议移动其中一员。
        stories = {positions[item['id']][0] for item in valid}
        identities = {item['source_identity_id'] for key, item in current.items()
                      if item.get('source_identity_id') and key in positions and positions[key][0] in stories}
        if len(identities) > 1 and not group.split_members:
            reasons.update((item['id'], 'protected') for item in valid)
            continue
        decision = _separation(row, stories, basis)
        # 同场人工独立也约束整条提议，先于去重，避免经第三个对象间接吞并。
        by_scene = defaultdict(set)
        for item in valid:
            by_scene[item['scene']].add(item['id'])
        if decision == 'independent' or any(
                ids.issuperset(pair) for scene, ids in by_scene.items() if scene in draft.contexts
                for pair in draft.contexts[scene].independent_pairs):
            reasons.update((item['id'], 'independent') for item in valid)
            continue
        if (group.split_members or group.corrected_kind) and (keys & conflicts or any(link.basis == 'duplicate' for link in group.links)):
            continue
        if group.split_members:
            if decision or group.corrected_kind or not group.links or len(valid) != len(keys):
                continue
            if (group.counter_scene not in unchanged or not group.counter_quote
                    or group.counter_quote not in before[group.counter_scene]['text']
                    or not any(len(part) == len(keys) for part in _supported_parts(group, valid, {}, original))):
                continue
            if not targets and not any(item['fresh'] and item['scene'] == group.counter_scene
                                       and item == current.get(key) for key, item in original.items()):
                continue
            if not _automatic(valid, positions, targets):
                reasons.update((key, 'suggestion') for key in keys)
                continue
            _split(group, valid, positions, names, automatic, assignments, reasons)
            continue
        if group.corrected_kind:
            if (decision or not group.links or len(valid) != len(keys)
                    or not any(item['fresh'] or item['requested'] for item in valid)
                    or {item['kind'] for item in valid} != {'scene', 'prop'}):
                continue
            corrected = [dict(item, kind=group.corrected_kind) for item in valid]
            if not any(len(part) == len(keys) for part in _supported_parts(group, corrected, {}, original)):
                continue
            if not _automatic(valid, positions, targets):
                reasons.update((key, 'suggestion') for key in keys)
                continue
            valid = [dict(item, fresh=True) for item in corrected]
        redirects = {}
        if not decision:
            valid, redirects = _consolidate(group, valid, reviewed, draft, positions, reasons, duplicates)
            if 'survivors' in result:
                result['survivors'].update(redirects)
        for item in valid:
            key = item['id']
            if item['description'] != original[key]['description']:
                assignments[key] = dict(story=item['story'], appearance=item['appearance'], kind=item['kind'],
                                        description=item['description'], task=item['task'])
        for entries in _supported_parts(group, [item for item in valid if not item['protected']], redirects, original, sources):
            if not any(item['requested'] if targets else item['fresh'] for item in entries):
                continue
            if _suggestions(entries, positions, draft, reasons, suggestions):
                continue
            # 无法追溯来源时仅允许上面的人工合并建议，不以该成员为自动归组依据。
            if decision or any(item['unknown'] for item in entries):
                continue
            plan = group_plan(group, entries, positions, targets)
            if not plan:
                reasons.update((item['id'], 'ambiguous') for item in entries)
                continue
            story, name, entries = plan
            # 临时状态仅还原证据链内成对的自动候选，独立的持久形象不能吸收它们。
            temporary = set(group.temporary_members)
            states = [item for item in entries if item['id'] in temporary]
            if len(states) > 1 and conflicts.isdisjoint(temporary) and all(item['fresh'] and not item['adopted'] for item in states):
                entries = [dict(item, temporary=True) if item['id'] in temporary else item for item in entries]
            profiles = dict(appearances.get(story, {}))
            pending = set()
            planned = _place_group(entries, story, profiles, positions, pending)
            if not planned:
                reasons.update((item['id'], 'conflict') for item in entries)
                continue
            reasons.update((item['id'], 'existing') for item in entries)
            positions.update(planned)
            appearances[story] = profiles
            if story not in outside and (story not in names or names[story] == automatic.get(story)):
                names[story] = automatic[story] = name
            descriptions = {}
            if (story not in outside and not pending and conflicts.isdisjoint(planned)
                    and not any(owner == story and key not in planned for key, (owner, _, _) in positions.items())):
                descriptions = _share_appearance(group, entries, planned, profiles, conflicts)
            for item in entries:
                if not item['fresh']:
                    continue
                key = planned[item['id']][2]
                local = descriptions.get(item['id'], item['description'])
                if (targets and initial[item['id']] == positions[item['id']] and local == item['description']
                        and item['kind'] == original[item['id']]['kind']):
                    continue
                assignments[item['id']] = dict(story=story, appearance=key, description=local, task=item['task'], kind=item['kind'])
                if item['id'] in pending:
                    assignments[item['id']]['match_required'] = True
    if initial.keys() != positions.keys():
        row.contexts = {scene: value.model_dump(mode='json') for scene, value in dict(draft.contexts).items()}
    if assignments or initial.keys() != positions.keys() or names != draft.story_names:
        retired = {owner for owner, _, _ in initial.values()} - {owner for owner, _, _ in positions.values()}
        for owner in retired.intersection(automatic):
            names.pop(owner, None)
            automatic.pop(owner)
            appearances.pop(owner, None)
        row.organization_state = {**(row.organization_state or {}), 'automatic_names': automatic}
        row.story_names = names
        row.appearances = appearances
        row.revision += 1

    if targets:
        changed_scenes = {initial[key][1] for key in initial.keys() - positions.keys()}
        sources = {item.scene_id: item.task_id for item in reviewed if item.scene_id in changed_scenes}
        affected_members = {item.candidate.id: {**assignments[item.candidate.id], 'name': item.candidate.name, 'scene': item.scene_id,
                                     'source': initial[item.candidate.id][0], 'asset': item.asset_id, 'image': item.image_file_id}
                   for item in reviewed if item.candidate.id in assignments}
        for key in initial.keys() - positions.keys():
            item = original[key]
            affected_members[key] = dict(scene=item['scene'], name=item['name'], story=initial[key][0], merged=True)
        storyboard_undo.remember(row, snapshot, task.id, affected_members, sources=sources,
                                 root=task.input_snapshot.get('organization_root'))
    entries = []
    omitted = set(result.get('omitted', []))
    failed = {key for batch in result.get('failed_batches', []) for key in batch}
    retried = {key for batch in task.input_snapshot.get('retry_batches', []) for key in batch}
    for key, item in original.items():
        if targets and key not in targets:
            continue
        story, scene, look = positions.get(key, (item['story'], item['scene'], item['appearance']))
        reason = reasons.get(key, 'unfinished' if key in participants and (item['fresh'] or item['requested']) else
                             'existing' if not item['fresh'] or item.get('default_production') else 'unrelated')
        if key not in positions:
            reason = 'merged' if key in initial else 'invalid'
        elif scene not in unchanged:
            reason = 'expired'
        elif item['protected'] or current.get(key) != item or (item['unknown'] and key not in suggestions):
            reason = 'protected'
        elif key in conflicts or assignments.get(key, {}).get('match_required'):
            reason = 'ambiguous'
        elif initial[key] != positions[key] or assignments.get(key, {}).get('kind', item['kind']) != item['kind']:
            reason = 'changed'
        if reasons.get(key) == 'suggestion' and reason == 'protected' and item == current.get(key):
            reason = 'suggestion'
        if key in details:
            reason = 'suggestion'
        if key in duplicates:
            reason = 'conflict'
        if key in failed and reason not in ('protected', 'expired', 'invalid'):
            reason = 'failed'
        elif retried and key not in retried and reason == 'unrelated':
            reason = 'existing'
        if key in omitted:
            reason = 'capacity'
        if key in result.get('expired_batches', ()):
            reason = 'expired'
        entries.append(dict(detail_of=details.get(key), duplicate_of=duplicates.get(key), id=key, scene=scene, task=item['task'], story=story, appearance=look,
                            name=item['name'], excerpt=item['excerpt'], evidence=evidence.get(key, ''), reason=reason, **suggestions.get(key, {})))
    for key, saved in task.input_snapshot.get('manual_basis', {}).items():
        if key in targets and key not in original:
            entries.append(dict(id=key, reason='expired', evidence='', stale=True,
                                **{field: value for field, value in saved.items() if field != 'adopted'}))
    stories = defaultdict(set)
    for story, scene, _ in positions.values():
        stories[story].add(scene)
    result['identity_basis'] = basis
    unchecked = defaultdict(list)
    checked = set(result.get('checked_clues', []))
    scenes_in_scope = {entry['scene'] for entry in entries if entry['id'] in participants}
    for scene in context:
        if scene['scene'] in scenes_in_scope:
            unchecked[scene['scene']].extend(clue['summary'] for clue in scene['clues'] if clue['id'] not in checked)
    result['report'] = dict(unchecked_clues={k: v for k, v in unchecked.items() if v}, entries=entries,
                            before=len({p[0] for p in initial.values()}), after=len(stories),
                            reused=sum(len(scenes) > 1 for scenes in stories.values()),
                            independent=sum(entry['reason'] == 'independent' for entry in entries), scope=task.input_snapshot.get('manual_scope', 'batch'))


async def latest_report(db, row, items):
    """报告只读取最近一次完成的快照，逐成员与当前关系比较。 """
    task = await db.scalar(select(Task).where(
        Task.target_type == 'storyboard_organization', Task.target_id == row.id,
        Task.status.in_(['succeeded', 'failed', 'cancelled'])).order_by(Task.finished_at.desc(), Task.input_snapshot['object_order'].as_string().desc(), Task.id.desc()).limit(1))
    if not task:
        return None
    data = (task.result or {}).get('report')
    if not data:
        if task.status not in ('failed', 'cancelled'):
            return None
        size = len({item.story_id or item.candidate.id for item in items})
        data = dict(scope=task.status, before=size, after=size, reused=0, independent=0, entries=[])
    report = OrganizationReport(id=task.id, finished=task.finished_at.isoformat() + 'Z', **data)
    latest = {item.candidate.id: item for item in items}
    previous = (task.result or {}).get('identity_basis', {})
    current = {item['scene']: identity_basis(item['explanations'], item['notes']) for item in draft_scene_context(read_draft(row))}
    for entry in report.entries:
        item = latest.get(entry.id)
        if entry.reason == 'merged':
            entry.stale = item is not None
            continue
        if item and entry.task == item.task_id and entry.scene in previous:
            item.basis_changed = previous[entry.scene] != current.get(entry.scene)
        entry.stale = entry.stale or not item or item.basis_changed or (entry.task, entry.story, entry.appearance) != (
            item.task_id, item.story_id or item.candidate.id, item.appearance_id)
    for entry in report.entries:
        related = entry.detail_of or entry.duplicate_of
        if related:
            peer = next((other for other in report.entries if other.id == related), None)
            entry.stale |= not peer or peer.stale
            context = (row.contexts or {}).get(entry.scene, {})
            if sorted([entry.id, related]) in context.get('independent_pairs', []):
                entry.stale = True
        if entry.anchor:
            anchor = latest.get(entry.anchor)
            entry.stale |= not anchor or not anchor.adopted or anchor.story_id != entry.target or anchor.appearance_id != entry.look
    for chain in _chains(report.entries):
        if _separation(row, {chain[0].target, *(entry.story for entry in chain)}, current) == 'independent':
            for entry in chain:
                entry.reason = 'independent'
                entry.anchor = entry.target = entry.look = None
    report.independent = sum(entry.reason == 'independent' for entry in report.entries)
    return report


def _chains(entries):
    groups = defaultdict(list)
    for entry in entries:
        if entry.reason == 'suggestion' and entry.anchor:
            groups[entry.anchor].append(entry)
    return groups.values()


async def check_suggestions(db, row, draft, review, body):
    """校验最新报告、依赖与成员来源，再交给普通归属事务集中处理。"""
    report = await latest_report(db, row, review.items)
    changes = body.group_changes
    mixed = any((body.decisions, body.adjustment, body.delete_group, body.shared_descriptions, body.group_names))
    if body.revision != row.revision or row.stage != 'configure' or body.safe_only:
        raise HTTPException(409, '请重新核对整理建议')
    if not report or report.id != body.report_id or not changes or body.expected_impact is None or mixed:
        raise HTTPException(409, '请重新核对整理建议')
    entries = {entry.id: entry for entry in report.entries if entry.reason == 'suggestion'}
    adopted = {item.candidate.id for item in review.items if item.adopted}
    for key, change in changes.items():
        entry = entries.get(key)
        if not entry or entry.stale or change.task_id != entry.task or key not in adopted or key in draft.contexts[entry.scene].manual_memberships:
            raise HTTPException(409, '请重新核对整理建议')
        incomplete = any(other.anchor == entry.anchor and other.id not in changes for other in entries.values())
        if (change.story_id != entry.target or change.appearance_id != entry.look or change.appearance_name
                or change.reference_changed or incomplete):
            raise HTTPException(409, '请重新核对整理建议')

    if body.keep_separate:
        state = dict(row.organization_state or {})
        separate = list(state.get('separate', []))
        basis = {item['scene']: identity_basis(item['explanations'], item['notes']) for item in draft_scene_context(read_draft(row))}
        scenes = {item.candidate.id: item.scene_id for item in review.items}
        for chain in _chains(report.entries):
            if chain[0].id not in changes:
                continue
            stories = sorted({chain[0].target, *(item.story for item in chain)})
            affected = {scenes[chain[0].anchor], *(item.scene for item in chain)}
            separate = [item for item in separate if item['stories'] != stories]
            separate.append(dict(stories=stories, basis={key: basis[key] for key in affected}))
        row.organization_state = {**state, 'separate': separate}
        row.revision += 1
        row.record_action()
