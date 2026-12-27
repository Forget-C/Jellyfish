"""制作补查按单条授权。采用时只接收回执编号和勾选项，不接收改写内容。"""
from uuid import uuid4

from fastapi import HTTPException

from app.schemas.studio.production_objects import ObjectChoice, ObjectDecision, ObjectDesign
from app.services.chapters.direction_agent import DirectionScope
from app.services.chapters.plan_direction import direction_scope, owned_direction_task
from app.services.chapters.production_objects import update_designs, validate_designs
from app.services.chapters.shooting_plans import detail


def review_scope(plan, target, question):
    """复用正式范围和未决检查，工具只读疑点所需的制作信息。"""
    if not target or target in plan.shooting_order:
        raise HTTPException(422, '请选择一个剧本条目')
    scope = direction_scope(plan, target, profession='objects')
    scene = scope.scenes[0]
    text = scene['items'][0]['text']
    designs = {row['object_id']: row for row in plan.object_designs or [] if row['scene_id'] == scene['id']}
    choices = {}
    reserved = {row['name'] for row in plan.object_reviews
                if row['item_id'] == target and row.get('rejected') and not row.get('variation')}
    current = detail(plan)
    source = next(s for s in current.structured_script.scenes if s.id == scene['id'])
    members = {p.id: p.name for p in source.participants}
    # 参与者编号在稿内唯一，只核对本场称呼。工具不接收其他条目或整份调度。
    reserved.update(members.values())
    reserved.update(player.alias for shot in current.shots if shot.staging
                    for player in shot.staging.players if player.participant_id in members and player.alias)
    for obj in current.production_objects:
        uses = [use for use in obj.uses if use.scene_id == scene['id']]
        if not uses:
            continue
        reserved.add(obj.name)
        if not any(use.item_id == target for use in uses):
            continue
        design = designs.get(obj.id, {})
        row = choices[obj.id] = dict(name=obj.name, choice=design.get('choice'))
        if question == 'appearance':
            looks = {str(use.look_id) for use in uses if use.item_id == target and use.look_id}
            if not looks:
                looks.add(design.get('look_id'))
            row.update(variation=design.get('variation'), looks=[look['description']
                       for look in plan.shared_looks or [] if look['id'] in looks])
    data = dict(question=question, text=text, choices=choices,
                reserved=sorted(name for name in reserved if name and name in text))
    return DirectionScope(target=target, scenes=[dict(id=scene['id'])], requirements={}, objects=data,
                          script_requirements='', statement='', decisions={})


async def apply_review(db, chapter, plan, review):
    """整批核对。只有明确选中的项进入本场，暂缓与采用记录独立于导演决定。"""
    task = await owned_direction_task(db, chapter, plan, review.task_id)
    metadata = task.input_snapshot['task_public_metadata']
    scope = DirectionScope.model_validate(task.input_snapshot['agent_input'])
    proposals = (task.result or {}).get('proposals', [])
    if (not scope.objects or not proposals or metadata['revision'] != plan.revision
            or metadata['chapter_id'] != chapter.id or scope != review_scope(plan, scope.target, scope.objects['question'])):
        raise HTTPException(409, '补查依据已变化，请重新核对')
    chosen = set(review.selected)
    rejected = set(review.rejected)
    if (len(chosen | rejected) != len(review.selected) + len(review.rejected)
            or not (chosen | rejected) <= set(range(len(proposals)))):
        raise HTTPException(422, '请选择本次补查的独立建议')
    scene = scope.scenes[0]['id']
    history = [row for row in plan.object_reviews
               if row['item_id'] != scope.target or row['selected'] or
               not any(p['name'] == row['name'] for p in proposals)]
    designs = plan.object_designs or []
    for index, row in enumerate(proposals):
        history.append(dict(row, item_id=scope.target, selected=index in chosen))
        if index in rejected:
            history[-1]['rejected'] = True
        if index not in chosen:
            continue
        owner = row.get('object_id')
        if row.get('variation'):
            current = next((d for d in designs if d['scene_id'] == scene and d['object_id'] == owner), {})
            base = dict(scene_id=scene, object_id=owner, purposes=[], members=[], relations=[])
            design = ObjectDesign.model_validate(dict(base | current, variation=row['variation']))
            designs = update_designs(designs, design, None)
        else:
            key = str(uuid4())
            plan.manual_objects = [*(plan.manual_objects or []),
                                   dict(id=key, name=row['name'], scene_id=scene, mode='present', proposal_item=scope.target)]
            choice = ObjectChoice(method='part', part_of=owner) if owner else ObjectChoice(method='independent')
            decision = ObjectDecision(scene_id=scene, object_ids=['manual:' + key], choice=choice)
            designs = update_designs(designs, None, decision)
    validate_designs(detail(plan).production_objects, designs)
    plan.object_designs = designs
    plan.design_data = dict(plan.design_data or {}, _object_reviews=history)
