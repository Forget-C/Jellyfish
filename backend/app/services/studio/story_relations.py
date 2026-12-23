"""Read the latest decision for each relation, regardless of traversal direction."""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.story_relations import Endpoint, assess, relations
from app.models import StoryDecision
from app.models import StoryRelationDecision as Decision
from app.schemas.studio.story_relations import DirectRelations, RelationWrite, StoryRelation


async def direct(db: AsyncSession, project: str, identity: UUID) -> DirectRelations:
    """Exclude superseded revisions even when an endpoint changed."""
    newer = aliased(Decision)
    query = select(Decision.receipt).where(
        Decision.project_id == project,
        or_(Decision.source_id == str(identity), Decision.target_id == str(identity)),
        ~select(newer.revision).where(newer.project_id == project, newer.relation_id == Decision.relation_id,
                                     newer.revision > Decision.revision).exists(),
    ).order_by(Decision.relation_id)
    # At this stage every published identity is a valid creator setting.
    for endpoint in (Decision.source_id, Decision.target_id):
        query = query.where(select(StoryDecision.identity_id).where(
            StoryDecision.project_id == project, StoryDecision.identity_id == endpoint,
        ).exists())
    roles = {key: [item.source, item.target] for key, item in relations().items() if item.category == "kinship"}
    return DirectRelations(items=(await db.scalars(query)).all(), roles=roles)


async def _endpoint(db: AsyncSession, project: str, identity: UUID):
    key = str(identity)
    data = await db.scalar(select(StoryDecision.receipt).where(
        StoryDecision.project_id == project, StoryDecision.identity_id == key,
    ).order_by(StoryDecision.revision.desc()).limit(1).with_for_update())
    if not data:
        raise HTTPException(404, "找不到本项目的关系端点")
    return Endpoint(key, data["attributes"].get("kind"), project, key)


# A bare conventional term is not an independent project setting, even if
# the optional original term was left empty. Free prose requires author confirmation.
_ELDER = {"哥哥", "姐姐", "older brother", "older sister"}
_TERMS = _ELDER | {"弟弟", "妹妹", "爸爸", "妈妈", "叔叔", "阿姨", "父亲", "母亲", "哥哥姐姐",
                   "爷爷", "奶奶", "外公", "外婆", "brother", "sister", "father", "mother", "uncle", "aunt"}


async def _validate(db: AsyncSession, project: str, change: RelationWrite):
    if (not change.confirmed_setting or change.evidence == change.term
            or change.evidence.casefold().strip("。.!！") in _TERMS):
        raise HTTPException(422, "请独立确认亲属关系，不能只凭称呼建立关系")
    if change.source_id == change.target_id:
        raise HTTPException(422, "关系两端必须是不同身份")
    if (change.term or "").casefold() in _ELDER and change.semantic != "older_sibling":
        raise HTTPException(422, "年长手足称呼与关系含义不符，请核对")
    source = await _endpoint(db, project, change.source_id)
    target = await _endpoint(db, project, change.target_id)
    qualifiers = change.model_dump(include={"term", "kinship_type"}, exclude_none=True)
    try:
        assessment = assess(change.semantic, source, target, category="kinship", qualifiers=qualifiers,
                            reusable=True, evidenced=True, approved=True)
    except ValueError as exc:
        raise HTTPException(422, "请补充具体亲属类别，或选择亲属未细分") from exc
    if assessment.scope != "project":
        raise HTTPException(422, "该关系不适用于项目")


async def write_relation(db: AsyncSession, project: str, change: RelationWrite) -> StoryRelation:
    """Serialize replay and revisions under the caller's project lock."""
    definition = relations()[change.semantic]
    values = change.model_dump(exclude={"expected_revision", "relation_id"})
    if definition.symmetric and str(change.source_id) > str(change.target_id):
        values["source_id"], values["target_id"] = change.target_id, change.source_id
    prior = await db.scalar(select(Decision.receipt).where(
        Decision.project_id == project, Decision.request_id == str(change.request_id),
    ).with_for_update())
    if prior:
        original = StoryRelation.model_validate(prior)
        if (original.model_dump(include=set(values)) != values
                or original.revision != change.expected_revision + 1
                or change.relation_id != (original.id if original.revision > 1 else None)):
            raise HTTPException(409, "请求标识已用于其他关系设定")
        return original
    await _validate(db, project, change)
    revision = 0
    if change.relation_id:
        revision = await db.scalar(select(Decision.revision).where(
            Decision.project_id == project, Decision.relation_id == str(change.relation_id),
        ).order_by(Decision.revision.desc()).limit(1).with_for_update())
        if revision is None:
            raise HTTPException(404, "关系不存在")
    if revision != change.expected_revision:
        raise HTTPException(409, "关系已变化，请重新核对")
    receipt = StoryRelation(**values, project_id=project, id=change.relation_id or uuid4(),
                            symmetric=definition.symmetric, revision=change.expected_revision + 1)
    db.add(Decision(project_id=project, request_id=str(receipt.request_id), relation_id=str(receipt.id),
                    source_id=str(receipt.source_id), target_id=str(receipt.target_id),
                    revision=receipt.revision, receipt=receipt.model_dump(mode="json")))
    await db.flush()
    return receipt
