"""只将单位置编写依据交给 Agent。正式引用始终由服务端还原。"""
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError

from app.services.chapters.direction_agent import DirectionScope, DirectionResult
from app.services.chapters.shooting_plans import prompt_basis
from app.services.chapters.storyboard_draft import _control, _read_and_propose
from app.services.directing.errors import DirectingOutputError


async def writing_scope(db, chapter, plan, body):
    """冻结本位置的现稿与已采用设计。未授权的其他镜头和旧设计不进入查阅结果。"""
    draft = body.writing
    if not body.storyboard or body.target != str(draft.shot_id) or any((
            body.redo, body.structure, body.shot_review, body.wait_for_scene, body.coordinate_from)):
        raise HTTPException(422, '请单独授权所选镜头的一个编写位置')
    basis = await prompt_basis(db, chapter, plan, draft)
    position = basis['position']
    shot = basis['shot']
    video = 'model_id' in position
    segment = draft.purpose == 'segment'
    if video:
        from app.services.chapters.plan_video import check_video
        from app.services.generation_canvas.model_options import get_video_planning_option
        from app.schemas.studio.shooting_plans import VideoPosition
        option = await get_video_planning_option(db, position['model_id'], selecting=False)
        if not option.capability:
            raise HTTPException(409, '请核对当前视频模型能力')
        check_video(option.capability, VideoPosition.model_validate(position))
    current = draft.model_dump(mode='json')
    refs = current.pop('references', [])
    selected = [dict(code='R' + uuid4().hex, participant_id=r['participant_id'], purpose=r['purpose'],
                     source=r['source'], span_id=r.get('span_id')) for r in refs]
    players = {p['participant_id']: p for p in (shot.get('staging') or {}).get('players', [])}
    for ref in selected:
        player = players[ref['participant_id']]
        ref['staging'] = {key: player[key] for key in ('alias', 'position', 'gaze', 'holding') if player.get(key)}
        if ref['span_id']:
            span = next(row for row in player['spans'] if row['id'] == ref['span_id'])
            ref['staging']['span'] = {k: v for k, v in span.items() if k != 'reference'}
    fields = ['intent', 'technique'] if not segment else ['technique']
    if video and not segment:
        fields.extend(['picture', 'sound'])
    designs = [d for d in basis['designs'] if d['status'] not in ('elsewhere', 'production')
               and (video or d['part'] in ('camera', 'art', 'objects'))]
    old = next((p for p in (plan.design_data or {}).get('_position_prompts', [])
                if all(p[k] == current[k] for k in ('shot_id', 'approach_id', 'position_id', 'purpose'))), None)
    changes = [k for k in basis if old and old['basis'].get(k) != basis[k]]
    position.pop('file_id', None)
    for image in position.get('image_inputs', []):
        image.pop('file_id', None)
    bridge = (position.get('segment') or {}).get('bridge')
    if bridge:
        bridge.pop('file_id', None)
    if segment:
        position['position'].pop('intent', None)
    writing = dict(position=position, shot={k: shot.get(k) for k in fields}, designs=designs,
                   changes=changes, text=draft.text, references=selected)
    if video and body.prompt_review:
        from app.services.generation_canvas.capabilities import video_timing
        writing['capability'] = video_timing(option.capability)
    return DirectionScope(target=body.target, suggestion=body.suggestion, statement='', decisions={},
                          requirements={}, script_requirements='', scenes=[dict(items=[dict(id=draft.position_id)])],
                          storyboard=dict(writing=writing, original=draft.model_dump(mode='json')))


class Reply(BaseModel, extra='forbid'):
    text: str = Field(pattern=r'\S')
    check: str = Field(pattern=r'\S')
    codes: list[str]


def write_candidate(llm, scope):
    """临时代号按本次授权顺序消解，禁止模型追加或改绑来源。"""
    reply, _ = _read_and_propose(llm, scope, 'plan-writing', '仅编写本次授权的一份提示词。')
    try:
        value = Reply.model_validate_json(reply.text)
    except ValidationError as error:
        first = error.errors()[0]
        if first['loc'] == ('text',) and first['type'] in ('missing', 'string_pattern_mismatch'):
            raise DirectingOutputError('本位置正文不能为空，请仅补写此位置') from error
        raise DirectingOutputError('请仅提交本位置正文、核对说明和代号列表') from error
    expected = [ref['code'] for ref in scope.storyboard['writing']['references']]
    if value.codes != expected or any(code in value.text for code in expected):
        raise DirectingOutputError(f'请按本次顺序提交 {len(expected)} 个素材代号，正文不含代号')
    candidate = dict(scope.storyboard['original'], text=value.text)
    _control(llm, scope, None, frozenset([candidate['position_id']]))
    return DirectionResult(target=scope.target, status='candidate', excerpt=candidate['position_id'],
                           text=value.check, writing=candidate)
