"""以方案实际采用的剧本和要求受理导演任务。"""
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.services.chapters.direction_agent import DirectionScope
from app.services.chapters.shooting_plans import read
from app.services.one_shot_agents import PLAN_DIRECTION
from app.services.one_shot_tasks import submit_one_shot_task


class DirectionRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_id: UUID
    revision: int = Field(ge=1)
    target: str = Field(description='指定场次或条目 ID，空字符串表示方案拍摄范围内的完整阐述')


def direction_scope(plan, target):
    """正向投影正文。未决仅阻止包含相应位置的任务，不以原文或旧解释补项。"""
    script = plan.structured_script
    proof = script.get('conversion') or {}
    pending = {row['target'] for row in proof.get('pending_participants', [])}
    pending.update(key for row in proof.get('fact_waits', []) for key in row['targets'])
    pending.update(key for row in script.get('recipient_edits', []) for key in row['pending'])
    direction = plan.direction or {}
    statement = direction.get('statement', '')
    decisions = direction.get('decisions', {})
    if (not target and statement) or target in decisions:
        raise HTTPException(409, '已有可复用的导演决定')
    scenes = []
    related = {}
    for scene in script['scenes']:
        if scene['id'] not in plan.shooting_order:
            continue
        names = {p['id']: p['name'] for p in scene['participants']}
        items = []
        for item in scene['items']:
            if target and target not in (scene['id'], item['id']):
                continue
            if item['id'] in pending or (item.get('piece') or {}).get('original') in pending:
                raise HTTPException(409, '本次范围有未决剧情，请先核对或缩小范围')
            participants = [dict(name=names[key], **item['participation'].get(key, {}))
                            for key in item['participant_ids']]
            items.append(dict(id=item['id'], kind=item['kind'], text=item['text'], participants=participants,
                              attributes=item['attributes']))
            if item['id'] in decisions:
                related[item['id']] = decisions[item['id']]
        if items:
            if scene['id'] in decisions:
                related[scene['id']] = decisions[scene['id']]
            scenes.append(dict(id=scene['id'], heading=scene.get('heading') or scene.get('title'),
                               requirements=scene.get('requirements'), items=items))
    if not scenes:
        raise HTTPException(422, '请选择方案内有效的场次或条目')
    requirements = dict(plan.requirements or {})
    if requirements.get('timings'):
        included = {row['id'] for scene in scenes for row in [scene, *scene['items']]}
        requirements['timings'] = {key: value for key, value in requirements['timings'].items()
                                   if not key or key in included}
    return DirectionScope(target=target, scenes=scenes, requirements=requirements,
                          script_requirements=script.get('requirements') or '', statement=statement, decisions=related)


async def submit_direction(db, chapter, plan_id, body):
    """同一章锁与方案修订保护授权，任务成功仅生成候选。"""
    plan = await read(db, chapter.id, plan_id)
    if body.revision != plan.revision:
        raise HTTPException(409, '方案已更新，请重新打开核对')
    return await submit_one_shot_task(
        db, operation=PLAN_DIRECTION, inputs=direction_scope(plan, body.target), request_id=body.request_id.hex,
        project_id=chapter.project_id, target_type='shooting_direction', target_id=plan.id, reject_active=True,
        metadata=dict(chapter_id=chapter.id, plan_id=plan.id, target=body.target, revision=plan.revision),
        request_payload=dict(chapter_id=chapter.id, **body.model_dump(mode='json')), title='生成导演决定')


async def verify_direction(db, project_id, plan_id, metadata):
    """领取、模型实发和查证前复核实际归属与授权时的方案修订。"""
    from app.services.studio.project_access import require_chapter
    chapter = await require_chapter(db, metadata['chapter_id'], 'read')
    await require_chapter(db, chapter.id, 'execute')
    plan = await read(db, chapter.id, plan_id)
    if (chapter.project_id != project_id or plan.id != metadata['plan_id']
            or plan.revision != metadata['revision']):
        raise HTTPException(409, '方案依据已变化，请重新核对')
