"""新方案只在创建时按已核对的项目故事角色预填，后续保留本场选择。"""
from fastapi import HTTPException

from app.schemas.studio.projects import ChapterRead
from app.schemas.studio.role_casting import PlanCastingSuggestion
from app.services.chapters.confirmation_review import digest
from app.services.chapters.production_objects import enumerate_objects
from app.services.chapters.scene_character import pending_items
from app.services.studio.project_access import allows_story, require_chapter, require_project
from app.services.studio.role_casting import casting_key, linked_role, project_view
from app.services.studio.story_identities import ProjectStoryGraph


async def preview(db, project_id, chapter_id):
    """只读核对正式稿，不建立方案。"""
    chapter = await require_chapter(db, chapter_id, 'read')
    if chapter.project_id != project_id:
        raise HTTPException(404, '章节不属于该项目')
    return await _suggestions(db, chapter)


async def _suggestions(db, chapter, selected=None):
    project = await require_project(db, chapter.project_id, 'read', lock=selected is not None)
    if not await allows_story(db, project.id, 'read'):
        raise HTTPException(403, '无权读取故事资料')
    current = ChapterRead.model_validate(chapter)
    script = current.structured_script
    if not script or not script.identity_basis or script.identity_basis.status != 'confirmed':
        raise HTTPException(409, '请先采用正式剧本并确认身份')
    raw = script.model_dump(mode='json')
    pending = pending_items(raw)
    uses = {}
    for obj in enumerate_objects(script):
        for use in obj.uses:
            if use.participant_id:
                uses.setdefault(use.participant_id, []).append(use)
    graph = ProjectStoryGraph(db, project.id)
    rows = {}
    cache = {}
    for scene in raw['scenes']:
        for member in scene['participants']:
            pid = member['id']
            if pid not in uses or (selected is not None and pid not in selected):
                continue
            row = PlanCastingSuggestion(scene_id=scene['id'], name=member['name'])
            rows[pid] = row
            if any(use.review_reason for use in uses[pid]):
                row.reason = 'stage'
                continue
            key = (member.get('identity_id'), member.get('role_id'))
            if key not in cache:
                linked = await linked_role(graph, chapter, raw, member)
                cache[key] = await _mapping(db, project, linked, selected is not None) if linked else None
            mapping = cache[key]
            if not mapping:
                row.reason = 'unlinked'
                continue
            view, invalid = mapping
            row.stage = view.stage
            row.candidates = view.candidates
            if any(pending.intersection((pid, scene['id'], use.item_id)) for use in uses[pid]):
                row.reason = 'review'
            elif not view.default_id:
                row.reason = 'invalid' if invalid else 'candidate' if view.candidates else 'empty'
            else:
                row.default_id = view.default_id
                row.basis = digest([chapter.id, current.basis_version, scene['id'], pid, view.basis])
    return rows


async def _mapping(db, project, linked, lock):
    person, role, match = linked
    record = (project.role_casting or {}).get(casting_key(person, role), {})
    view = await project_view(db, project, person, role, link=match, lock=lock)
    return view, bool(record.get('default_id') and not view.default_id)


async def adopt(db, chapter, body):
    """持章锁和项目锁逐个重算，任一所选位置失效则整次创建回滚。"""
    rows = await _suggestions(db, chapter, body.project_defaults)
    entries = {}
    for pid, basis in body.project_defaults.items():
        row = rows.get(pid)
        if (not row or row.basis != basis or
                (body.shooting_order is not None and row.scene_id not in body.shooting_order)):
            raise HTTPException(409, '项目默认选角或适用范围已变化，请重新预览')
        character = next(c for c in row.candidates if c.id == row.default_id)
        entries[pid] = dict(separate=False, uses={}, character_id=character.id,
                            character_name=character.name, from_project_default=True)
    return entries
