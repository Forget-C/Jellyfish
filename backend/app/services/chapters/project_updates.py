"""正式保存后的可选更新。每组使用独立保存点，各组结果和提交一起落库。"""
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select

from app.core.tenant_access import request_initiator
from app.models.story_evidence import ChapterUpdateReceipt
from app.models.studio_projects import ChapterHistory
from app.services.chapters import identity_group, project_differences
from app.services.chapters.confirmation_review import digest


class ProjectUpdates(BaseModel):
    """每个新建组或单项建议独立生效。"""
    model_config = ConfigDict(extra='forbid')
    request_id: UUID
    groups: list[identity_group.IdentityGroup | project_differences.SuggestionChoice] = Field(min_length=1, max_length=32)

    @field_validator('groups')
    @classmethod
    def independent_groups(cls, groups):
        """只接受本章独立称谓和不重叠的新建组，不借批量入口提交跨章决定。"""
        tokens = set()
        for group in groups:
            if isinstance(group, identity_group.IdentityGroup):
                keys = [item.token for item in group.identities] + group.dependent
            else:
                if group.action != '采用称谓' or group.additional or not group.expected_basis_version:
                    raise ValueError('请核对本章独立称谓及对应章稿版本')
                keys = [group.token]
            if len(set(keys)) != len(keys) or tokens.intersection(keys):
                raise ValueError('重复选择项目更新')
            tokens.update(keys)
        return groups


class UpdateResult(BaseModel):
    """按提交顺序返回，不将建议正文复制进回执。"""
    applied: bool
    created: dict[str, str] = {}
    reason: str = ''


class UpdateReceipt(BaseModel):
    """原请求对应的章史和当前正式版分列。"""
    request_id: str
    results: list[UpdateResult]
    history_id: int
    current_history_id: int
    current_matches: dict[str, str]


async def _version(db, chapter):
    return await db.scalar(select(ChapterHistory.id).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))


async def _apply(db, chapter, group):
    try:
        async with db.begin_nested():
            if isinstance(group, identity_group.IdentityGroup):
                return UpdateResult(applied=True, created=await identity_group.create(db, chapter, group))
            await project_differences.decide(db, chapter, group)
            return UpdateResult(applied=True)
    except HTTPException as error:
        if error.status_code not in (400, 409, 422):
            raise
        # 回滚后重新载入，不能将组内尚未生效的关联传给下一组。
        await db.refresh(chapter)
        return UpdateResult(applied=False, reason='建议或依据已变化，请重新核对' if error.status_code == 409
                            else '所选项不符合写入条件，请重新核对')


async def receipt(db, chapter, request_id, body=None):
    """调用方先锁项目和章。查询与重放均不改变已确认的决定。"""
    key = (chapter.project_id, str(request_id))
    row = await db.get(ChapterUpdateReceipt, key, with_for_update=body is not None)
    initiator = request_initiator(db)
    fingerprint = digest(body.model_dump(mode='json')) if body else None
    if row:
        if (row.initiator_user_id != initiator or row.chapter_id != chapter.id
                or row.result['instance'] != chapter.draft_instance_id
                or (body and row.fingerprint != fingerprint)):
            raise HTTPException(409 if body else 404, '未找到匹配的项目更新')
    elif body:
        if not await _version(db, chapter):
            raise HTTPException(409, '请先保存章节')
        results = [await _apply(db, chapter, group) for group in body.groups]
        row = ChapterUpdateReceipt(
            project_id=chapter.project_id, chapter_id=chapter.id, request_id=str(request_id),
            initiator_user_id=initiator, fingerprint=fingerprint,
            result=dict(instance=chapter.draft_instance_id, results=[result.model_dump() for result in results],
                        history_id=await _version(db, chapter)))
        db.add(row)
        await db.flush()
    else:
        raise HTTPException(404, '未找到匹配的项目更新')
    owners = {owner for result in row.result['results'] for owner in result['created']}
    current = {item['owner']: item['project_identity_id']
               for item in (chapter.understanding or {}).get('project_matches', [])
               if item['owner'] in owners and not item.get('needs_review')}
    return UpdateReceipt(request_id=row.request_id, **row.result, current_history_id=await _version(db, chapter),
                         current_matches=current)
